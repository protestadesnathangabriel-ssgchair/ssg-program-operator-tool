const test=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const {webcrypto}=require('node:crypto');
const {firestore,Quota,digest,fingerprint,validateProject}=require('../staging/library-migration/firestore.mjs');
const {inventory,compare,migrate,verify,rollback}=require('../staging/library-migration/workflow.mjs');

const sourceId='demo-ssg-library-source', destinationId='demo-ssg-library-dest';
const id=crypto.randomUUID();
const name=project=>'projects/'+project+'/databases/(default)/documents';
const address=project=>'http://127.0.0.1:8187/v1/'+name(project);
const str=stringValue=>({stringValue});
const searchTerms={arrayValue:{values:['migration','cafe','film','harmony','lyrics'].map(str)}};
const link='https://example.invalid/rehearsal.mp4';
const media='mediaLibrary/'+id+' café #',
  song='songLibrary/'+id,
  lyrics='lyricsLibrary/'+id,
  collision='mediaLibrary/'+id+'-collision',
  race='mediaLibrary/'+id+'-race',
  untouched='guides/'+id;
const typed={
  integer:{integerValue:'9223372036854775807'},double:{doubleValue:1.25},timestamp:{timestampValue:'2025-01-02T03:04:05.123456Z'},
  bytes:{bytesValue:'YWJj'},point:{geoPointValue:{latitude:14.5,longitude:121.25}},boolean:{booleanValue:true},
  reference:{referenceValue:name(sourceId)+'/mediaLibrary/reference'},
  nested:{mapValue:{fields:{zed:{nullValue:null},alpha:{arrayValue:{values:[str('first'),{integerValue:'-50'}]}}}}}
};
async function write(project,key,fields){
  const result=await fetch(address(project)+':commit',{method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},
    body:JSON.stringify({writes:[{update:{name:name(project)+'/'+key,fields}}]})});
  assert.equal(result.status,200,await result.text());
}
async function read(project,key){
  const result=await fetch(address(project)+'/'+key.split('/').map(encodeURIComponent).join('/'),{headers:{Authorization:'Bearer owner'}});
  if(result.status===404)return null;
  assert.equal(result.status,200);
  return result.json();
}
const quota=()=>new Quota(1000,1000);
const db=(project,role,budget=quota())=>firestore(project,role,{local:true,quota:budget,delay:0});
const journalFor=plan=>({version:1,plan:digest(plan),destination:destinationId,records:{}});
test.before(async()=>{
  for(const project of [sourceId,destinationId]){
    const result=await fetch('http://127.0.0.1:8187/emulator/v1/projects/'+project+'/databases/(default)/documents',{method:'DELETE'});
    assert.equal(result.status,200,await result.text());
  }
});

test('one paginated, typed migration with deployed adapter search, collisions and safe rollback',async()=>{
  await write(sourceId,media,{name:str('Migration Café Film'),searchText:str('Migration Café Film'),searchTerms,
    link:str(link),mediaType:str('video/mp4'),duration:str('1:35'),...typed});
  await write(sourceId,song,{title:str('Migration Harmony Song'),url:str(link),mimeType:str('audio/mpeg'),searchTerms,
    durationSeconds:{integerValue:'43'}});
  await write(sourceId,lyrics,{title:str('Migration Harmony Lyrics'),content:str('First verse\n\nSecond verse'),version:str('2025'),searchTerms});
  for(const key of [collision,race,untouched])await write(sourceId,key,{title:str('source')});
  await write(destinationId,collision,{title:str('destination')});
  await write(destinationId,untouched,{title:str('keep')});
  const folder=mkdtempSync(join(tmpdir(),'ssg-library-test-'));
  const paths=Object.fromEntries(['source','dest','plan','journal','verify'].map(key=>[key,join(folder,key+'.json')]));
  function cli(command,...args){
    return execFileSync(process.execPath,['staging/library-migration/cli.mjs',command,'--local',
      ...(!['inventory','compare'].includes(command)?['--source',sourceId,'--destination',destinationId,'--plan',paths.plan,'--journal',paths.journal]:[]),
      ...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
  }
  const load=key=>JSON.parse(readFileSync(paths[key],'utf8'));
  try{
    cli('inventory','--role','source','--project',sourceId,'--page','1','--out',paths.source);
    cli('inventory','--role','destination','--project',destinationId,'--page','1','--out',paths.dest);
    assert(!load('source').records.some(record=>record.key===untouched));
    cli('compare','--source',sourceId,'--destination',destinationId,'--source-inventory',paths.source,
      '--destination-inventory',paths.dest,'--out',paths.plan);
    assert(load('plan').collisions.some(record=>record.key===collision));
    assert.throws(()=>cli('migrate','--approve','wrong','--max-reads','100','--max-writes','10'),/reviewed dry-run/);
    await write(destinationId,race,{title:str('arrived after inventory')});
    const approval=digest(load('plan'));
    const args=['--approve',approval,'--batch','1','--max-reads','100','--max-writes','10','--delay-ms','0'];
    assert.throws(()=>cli('migrate',...args),error=>{
      assert.equal(error.status,2);
      const progress=error.stderr.trim().split('\n').map(line=>JSON.parse(line));
      assert.equal(progress[0].created,0);
      assert.equal(progress.at(-1).created,3);
      assert.equal(progress.at(-1).remaining,0);
      assert.equal(progress.at(-1).collisions,1);
      return true;
    });
    const snapshot=load('journal');
    assert.equal(snapshot.records[race].status,'collision');
    for(const key of [media,song,lyrics])assert.deepEqual((await read(destinationId,key)).fields,(await read(sourceId,key)).fields);
    assert.throws(()=>cli('migrate',...args),error=>error.status===2);
    assert.deepEqual(load('journal'),snapshot);
    assert.throws(()=>cli('verify','--out',paths.verify,'--max-reads','100','--delay-ms','0'),error=>error.status===2);
    assert.deepEqual(new Set(load('verify').verified),new Set([media,song,lyrics]));
    await deployedSearch();
    await write(destinationId,song,{title:str('edited after migration')});
    assert.throws(()=>cli('rollback','--approve-rollback',approval,'--max-reads','100','--max-writes','10','--delay-ms','0'),error=>error.status===2);
    assert.equal(await read(destinationId,media),null);
    assert.equal(await read(destinationId,lyrics),null);
    assert.equal((await read(destinationId,song)).fields.title.stringValue,'edited after migration');
    assert.equal((await read(destinationId,collision)).fields.title.stringValue,'destination');
    assert.equal((await read(destinationId,race)).fields.title.stringValue,'arrived after inventory');
    assert.equal((await read(destinationId,untouched)).fields.title.stringValue,'keep');
    assert(await read(sourceId,media));
  }finally{rmSync(folder,{recursive:true,force:true});}
});

async function deployedSearch(){
  const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
  const env=await initializeTestEnvironment({projectId:destinationId,firestore:{host:'127.0.0.1',port:8187,
    rules:execFileSync('git',['show','364753b:firestore.step4.rules'],{encoding:'utf8'})}});
  const firebase=require('firebase/compat/app');
  require('firebase/compat/firestore');
  const app=firebase.initializeApp({projectId:destinationId,apiKey:'synthetic'},id);
  try{
    const database=app.firestore();
    database.useEmulator('127.0.0.1',8187,{mockUserToken:{sub:'migration-officer'}});
    await write(destinationId,'users/migration-officer',{role:str('officer')});
    const auth={currentUser:{uid:'migration-officer'},onAuthStateChanged:handler=>handler(auth.currentUser)};
    const adapter=execFileSync('git',['show','364753b455c4c5340a3ca84417b3dd9242eab79f:firebase-adapter.js'],{encoding:'utf8'});
    const window={};
    const sdk={apps:[app],auth:Object.assign(()=>auth,{GoogleAuthProvider:class{setCustomParameters(){}}}),firestore:()=>database};
    runInNewContext(adapter,{window,firebase:sdk,crypto:webcrypto,console});
    const call=(method,value)=>new Promise((resolve,reject)=>window.google.script.run.withSuccessHandler(resolve)
      .withFailureHandler(reject).apiCall(method,[value]));
    const film=(await call('searchMcgiMedia','café film')).find(row=>row.id===media.split('/')[1]);
    assert.equal(film.url,link);
    assert.equal(film.durationSeconds,95);
    const track=(await call('searchMcgiSongs','harmony')).find(row=>row.id===id);
    assert.equal(track.link,link);
    assert.equal(track.durationSeconds,43);
    assert((await call('searchMcgiLyrics','harmony lyrics')).some(row=>row.id===id));
    assert.equal((await call('getMcgiLyric',id)).content,'First verse\n\nSecond verse');
  }finally{await app.delete();await env.cleanup();}
}

test('recovery, source drift, quota limits and guarded rollback',async()=>{
  const key='mediaLibrary/'+id+'-interrupted';
  const later='songLibrary/'+id+'-resume';
  for(const path of [key,later])await write(sourceId,path,{name:str(path)});
  const records=[];
  for(const path of [key,later])records.push({key:path,hash:fingerprint(await read(sourceId,path))});
  const plan=compare({version:1,role:'source',project:sourceId,records},
    {version:1,role:'destination',project:destinationId,records:[]},sourceId,destinationId);
  const journal=journalFor(plan), budget=quota();
  const source=db(sourceId,'source',budget), destination=db(destinationId,'destination',budget);
  const context={source,destination,quota:budget,batchSize:1,save(){}};
  await assert.rejects(migrate(plan,journal,{...context,destination:{...destination,async create(rows){
    await destination.create(rows);
    throw Error('Lost receipt');
  }}}),/Lost receipt/);
  assert.equal(journal.records[key].status,'pending');
  await migrate(plan,journal,context);
  assert.equal(journal.records[key].status,'unattributed');
  assert.equal(journal.records[later].status,'created');
  assert.equal((await verify(plan,journal,destination)).verified.length,1);
  await rollback(plan,journal,context);
  assert(await read(destinationId,key));
  assert.equal(await read(destinationId,later),null);
  const retryPlan={...plan,create:records.filter(record=>record.key===later)};
  const retryJournal=journalFor(retryPlan);
  await assert.rejects(migrate(retryPlan,retryJournal,{...context,
    destination:{...destination,async create(){throw Error('Interrupted before commit');}}
  }),/Interrupted before commit/);
  assert.equal(retryJournal.records[later].status,'pending');
  assert.equal(await read(destinationId,later),null);
  await migrate(retryPlan,retryJournal,context);
  assert.equal(retryJournal.records[later].status,'created');

  const driftKey='mediaLibrary/'+id+'-drift';
  await write(sourceId,driftKey,{name:str('changed')});
  const drift={...plan,create:[{key:driftKey,hash:digest({name:str('old')})}]};
  await assert.rejects(migrate(drift,journalFor(drift),context),/Source changed/);
  assert.equal(await read(destinationId,driftKey),null);
  const empty=journalFor(drift);
  await assert.rejects(migrate(drift,empty,{...context,quota:new Quota(10,0)}),/Write budget exhausted/);
  assert.deepEqual(empty.records,{});
  await assert.rejects(inventory(db(sourceId,'source',new Quota(1,0)),'source',sourceId,1),/Read budget exhausted/);
  await assert.rejects(source.create([]),/Source is read-only/);
  assert.throws(()=>validateProject('ssg-program-operator-tool','destination',false),/allowlisted/);
  assert.throws(()=>validateProject('ssg-program-operator-tool','source',true),/allowlisted/);
});


test('Firestore preconditions handle changes after the client checked',async()=>{
  const budget=quota();
  const destination=db(destinationId,'destination',budget);
  const existing='mediaLibrary/'+id+'-existing';
  const newKey='mediaLibrary/'+id+'-not-created';
  await write(destinationId,existing,{name:str('keep')});
  await assert.rejects(destination.create([newKey,existing].map(key=>({key,document:{fields:{name:str('replace')}}}))),/Firestore HTTP/);
  assert.equal(await read(destinationId,newKey),null);
  const before=await read(destinationId,existing);
  await write(destinationId,existing,{name:str('edited')});
  await assert.rejects(destination.remove([{key:existing,updateTime:before.updateTime}]),/Firestore HTTP/);
  assert.equal((await read(destinationId,existing)).fields.name.stringValue,'edited');
});

test('a write budget stop resumes the remaining approved entries without duplicates',async()=>{
  const records=[];
  for(let i=0;i<2;i++){
    const key='songLibrary/'+id+'-budget-'+i;
    await write(sourceId,key,{name:str(key)});
    records.push({key,hash:fingerprint(await read(sourceId,key))});
  }
  const plan=compare({version:1,role:'source',project:sourceId,records},
    {version:1,role:'destination',project:destinationId,records:[]},sourceId,destinationId);
  const journal=journalFor(plan);
  function context(quota){
    return {source:db(sourceId,'source',quota),destination:db(destinationId,'destination',quota),quota,batchSize:1,save(){}};
  }
  await assert.rejects(migrate(plan,journal,context(new Quota(20,1))),/Write budget exhausted/);
  const first=journal.records[records[0].key].updateTime;
  await migrate(plan,journal,context(new Quota(20,1)));
  assert.equal(journal.records[records[0].key].updateTime,first);
  assert.equal(journal.records[records[1].key].status,'created');
});
