const test=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {runInNewContext}=require('node:vm');
const {webcrypto}=require('node:crypto');
const {rootId,initialState,scan,reconcile,documents}=require('../staging/drive-media/indexer.mjs');
const {firestore,Quota,digest}=require('../staging/library-migration/firestore.mjs');
const {migrate,verify,rollback}=require('../staging/library-migration/workflow.mjs');

const {buildMediaPlan}=require('../staging/drive-media/planning.mjs');

const folder='application/vnd.google-apps.folder';
const file=(id,parent,fields={})=>({id,name:'Synthetic Café '+id,parents:[parent],mimeType:'video/mp4',
  webViewLink:'https://drive.google.com/file/d/'+id+'/view',...fields});
const directory=(id,parent)=>file(id,parent,{mimeType:folder});
const response=(body,status=200,headers)=>Response.json(body,{status,headers});
const synthetic=(pages,requests=[],responses={})=>async(path,query)=>{
  if(path){assert.equal(path,'/'+rootId);return response({id:rootId,name:'Synthetic root',mimeType:folder});}
  assert(!Object.hasOwn(query,'alt'));
  const id=query.q.split("'")[1], key=id+(query.pageToken?':'+query.pageToken:'');
  requests.push(key);
  if(responses[key]?.length)return responses[key].shift();
  const page=pages[key];
  if(!page)throw Error('Unexpected traversal '+key);
  return response(page);
};
const options={maxRequests:100,maxRecords:5000,pace:0,wait:async()=>{},save(){}};
const missing=response({error:{errors:[{reason:'forbidden'}]}},403);
test('bounded traversal resumes pages, deduplicates IDs, skips shortcuts and inaccessible descendants',async()=>{
  const pages={
    [rootId]:{files:[directory('one',rootId),directory('restricted',rootId),file('shortcut',rootId,{mimeType:'application/vnd.google-apps.shortcut'})],nextPageToken:'second'},
    [rootId+':second']:{files:[directory('one',rootId),file('known',rootId,{videoMediaMetadata:{durationMillis:'95000'}})]},
    one:{files:[directory('two','one'),directory(rootId,'one')]},
    two:{files:[directory('three','two')]},
    three:{files:[file('unknown','three'),file('no-link','three',{webViewLink:undefined})]}
  };
  const state=initialState(), calls=[], delays=[];
  let durable;
  const save=()=>{durable=JSON.parse(JSON.stringify(state));};
  await assert.rejects(scan(state,{...options,get:synthetic(pages,calls),save,maxRequests:2}),/request ceiling/);
  assert.deepEqual(calls,[rootId]);
  const later=[];
  await scan(durable,{...options,get:synthetic(pages,later,{
    restricted:[missing],two:[response({},429,{'Retry-After':'3'})]
  }),wait:async ms=>delays.push(ms)});
  assert(!later.includes(rootId));
  assert.equal(later.filter(key=>key==='two').length,2);
  assert(delays.includes(3000));
  assert.deepEqual(durable.unavailable,['restricted']);
  assert.equal(durable.shortcuts,1);
  assert.equal(durable.records.find(row=>row.driveFileId==='known').durationSeconds,95);
  assert.equal(durable.records.find(row=>row.driveFileId==='unknown').durationSeconds,undefined);
  assert.match(durable.records.find(row=>row.driveFileId==='unknown').folder,/one.*two.*three/i);
  assert.equal(durable.records.length,2);
});

test('large paginated index stops at record limit and reconciles moves, updates and unobserved files',async()=>{
  const pages={};
  for(let i=0;i<6;i++)pages[rootId+(i?':'+i:'')]={
    files:Array.from({length:200},(_,j)=>file('asset-'+i+'-'+j,rootId)),
    ...(i<5?{nextPageToken:String(i+1)}:{})
  };
  const state=initialState();
  await assert.rejects(scan(state,{...options,get:synthetic(pages),maxRecords:1000}),/record ceiling/);
  assert.equal(state.records.length,1000);
  const calls=[];
  await scan(state,{...options,get:synthetic(pages,calls)});
  assert.deepEqual(calls,[rootId+':5']);
  assert.equal(state.records.length,1200);
  const previous=structuredClone(state);
  state.records[0].folder='/Moved path';
  state.records[1].name='Renamed';
  state.records[2].modified='2026-01-01';
  state.records[3].indexedAt='different scan';
  state.records.pop();
  state.records.push({...state.records[0],driveFileId:'new-file'});
  state.unavailable.push('unlisted-folder');
  const change=reconcile(previous,state);
  assert.deepEqual(change.added,['new-file']);
  assert.deepEqual(change.unobserved,['asset-5-199']);
  assert.equal(change.updated.length,3);
  assert(change.updated[0].moved&&change.updated[1].renamed);
});

test('generated media can be indexed and searched through the existing adapter with gated Firestore writes',async()=>{
  const id='drive-test-'+crypto.randomUUID(), other='other-'+id, aliased='alias-'+id;
  const state=initialState();
  await scan(state,{...options,get:synthetic({[rootId]:{files:[
    file(id,rootId,{name:'Synthetic Café Rehearsal',videoMediaMetadata:{durationMillis:'95500'}}),
    file(other,rootId),file(aliased,rootId)
  ]}})});
  const docs=documents(state);
  const project='demo-ssg-library-dest', quota=new Quota(100,10);
  const destination=firestore(project,'destination',{local:true,quota,delay:0});
  const collision='mediaLibrary/'+other;
  await destination.create([{key:collision,document:{fields:{name:{stringValue:'Existing fixture'}}}}]);
  const alias='mediaLibrary/legacy-'+id;
  await destination.create([{key:alias,document:{fields:{link:{stringValue:'https://drive.google.com/file/d/'+aliased+'/view'}}}}]);
  const plan=await buildMediaPlan(state,project,destination.list('mediaLibrary',100,{includeFields:true}));
  assert.deepEqual(plan.create.map(row=>row.key),['mediaLibrary/'+id]);
  assert.equal(plan.aliasCollisions[0].destinationKey,alias);
  assert(plan.estimatedStorageBytes>4096);
  const journal={version:1,destination:project,plan:digest(plan),records:{}};
  const source={get:key=>docs.get(key)};
  const context={destination,source,quota,batchSize:1,save(){}};
  await assert.rejects(migrate(plan,journal,{...context,quota:new Quota(100,0)}),/budget exhausted/);
  await assert.rejects(migrate(plan,journal,{...context,destination:{...destination,create:()=>{throw Error('interrupted');}}}),/interrupted/);
  await migrate(plan,journal,context);
  const result=await verify(plan,journal,destination);
  assert.deepEqual(result.verified,['mediaLibrary/'+id]);
  assert(result.collisions[0].unchanged);
  const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
  const env=await initializeTestEnvironment({projectId:project,firestore:{host:'127.0.0.1',port:8187,
    rules:execFileSync('git',['show','364753b:firestore.step4.rules'],{encoding:'utf8'})}});
  const firebase=require('firebase/compat/app');
  require('firebase/compat/firestore');
  const app=firebase.initializeApp({projectId:project,apiKey:'test-only'},id);
  try{
    const uid='drive-fixture-officer';
    const {doc,setDoc,getDoc}=require('firebase/firestore');
    const viewer=env.authenticatedContext('drive-fixture-viewer').firestore();
    await assert.rejects(getDoc(doc(viewer,'mediaLibrary',id)),{code:'permission-denied'});
    await env.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),'users',uid),{role:'officer'}));
    const database=app.firestore();
    database.useEmulator('127.0.0.1',8187,{mockUserToken:{sub:uid}});
    const sdk={apps:[app],auth:Object.assign(()=>({currentUser:{uid},onAuthStateChanged:fn=>fn({uid})}),
      {GoogleAuthProvider:class{setCustomParameters(){}}}),firestore:()=>database};
    const window={};
    runInNewContext(execFileSync('git',['show','364753b:firebase-adapter.js'],{encoding:'utf8'}),{window,firebase:sdk,crypto:webcrypto,console});
    const results=await new Promise((resolve,reject)=>window.google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)
      .apiCall('searchMcgiMedia',['café rehearsal']));
    const match=results.find(row=>row.id===id);
    assert.equal(match.durationSeconds,95.5);
    assert.equal(match.url,'https://drive.google.com/file/d/'+id+'/view');
  }finally{await app.delete();await env.cleanup();await rollback(plan,journal,context);}
  assert.equal(await destination.get('mediaLibrary/'+id),null);
  assert(await destination.get(collision));
  assert(await destination.get(alias));
});
