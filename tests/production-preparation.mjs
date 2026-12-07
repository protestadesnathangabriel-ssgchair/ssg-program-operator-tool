import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {backup,collections,coverage,demo,encode,load,prefix,project,restore,sha,transport,verify} from '../production/backup.mjs';
import {classify,review} from '../production/compatibility.mjs';
import {capture} from '../production/metadata.mjs';
import {application,buildPackage,requireRelease,requireQuotaClearance,site,staging,v1,validateTargets,verifyAssets,verifyHostingProject} from '../production/transition.mjs';
import {rollbackMode} from '../production/rollback.mjs';
import {seed} from '../worker/model.mjs';

const typed=stringValue=>({stringValue});
const now='2026-01-01T00:00:00.123456Z';
const row=(path,fields)=>({name:prefix(demo)+'/'+path,createTime:now,updateTime:now,fields});
const settings={production:{firebase:project,site,hostingSite:'ssgoperate',workerName:'ssg-operate-v2-production',accountId:'a'.repeat(32),subdomain:'example'},
  staging:{...staging}};
const temp=t=>{const dir=mkdtempSync(join(tmpdir(),'ssg-prod-test-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};

test('targeted backup resumes and preserves typed records without querying other collections',async t=>{
  const dir=temp(t);
  const existing=row('guides/v1',{title:typed('Synthetic'),large:{integerValue:'9223372036854775807'},
    minusZero:{doubleValue:-0},point:{geoPointValue:{latitude:1,longitude:2}},bytes:{bytesValue:'AQID'},
    ref:{referenceValue:prefix(demo)+'/guides/v1'},timestamp:{timestampValue:now}});
  const lineup=row('lineups/deck',{name:typed('preserved')});
  const paths=[];
  let interrupted=true;
  const request=async(path,_body,cost,write,reserve)=>{
    assert.equal(write,false);
    reserve(cost);
    paths.push(path);
    const collection=path.split('?')[0].slice(1);
    assert(collections.includes(collection));
    if(collection==='guides'){
      if(!path.includes('pageToken='))return {documents:[existing],nextPageToken:'second'};
      if(interrupted)throw Error('interrupted');
    }
    return collection==='lineups'?{documents:[lineup]}:{};
  };
  await assert.rejects(backup({dir,projectId:demo,request}),/interrupted/);
  assert.equal(load(join(dir,'checkpoint.json')).reservedReads,40);
  interrupted=false;
  const {manifest,digest}=await backup({dir,projectId:demo,request});
  assert.equal(paths.filter(path=>path==='/guides?pageSize=20').length,1);
  assert.equal(manifest.documents,2);
  assert.equal(manifest.reservedReads,160);
  assert.equal(manifest.completeDatabase,false);
  assert.equal(manifest.coverage,coverage);
  assert(Object.is(load(join(dir,manifest.pages[0].file))[0].fields.minusZero.doubleValue,-0));
  const writes=[];
  const opts={dir,source:demo,target:demo,expected:digest,request:async(path,payload)=>{
    if(path===':commit'){writes.push(payload.writes[0]);return {};}
    return path==='/guides/v1'?{updateTime:'newer'}:null;
  }};
  assert.deepEqual(await restore(opts),{existing:1,missing:1,created:0,remaining:1});
  await restore({...opts,apply:true,maxWrites:1});
  assert.deepEqual(writes[0].currentDocument,{exists:false});
  assert.equal(writes[0].update.name,lineup.name);
  await assert.rejects(restore({...opts,target:project}),/original project/);
  writeFileSync(join(dir,manifest.pages[1].file),'[]');
  assert.throws(()=>verify(dir,demo,digest),/checksum mismatch/);
});

test('targeted budget is durable across retries and invocations',async t=>{
  const dir=temp(t);
  let calls=0;
  const request=transport(demo,{reads:1000,calls:100,local:true,wait:async()=>{},
    fetcher:async()=>{calls++;return new Response('',{status:503});}});
  await assert.rejects(backup({dir,projectId:demo,request,readLimit:50}),/budget exhausted/);
  assert.equal(calls,2);
  assert.equal(load(join(dir,'checkpoint.json')).reservedReads,40);
  await assert.rejects(backup({dir,projectId:demo,request,readLimit:50}),/budget exhausted/);
  assert.equal(calls,3);
  assert.equal(load(join(dir,'checkpoint.json')).reservedReads,50);
  assert.throws(()=>verify(dir,demo),/ENOENT/);
});

test('targeted protection rejects a legacy checkpoint and an excluded result',async t=>{
  const dir=temp(t);
  writeFileSync(join(dir,'checkpoint.json'),JSON.stringify({version:1,project:demo}));
  await assert.rejects(backup({dir,projectId:demo,request:()=>assert.fail('legacy checkpoint must not make requests')}),/coverage/);
  rmSync(join(dir,'checkpoint.json'));
  await assert.rejects(backup({dir,projectId:demo,request:async(_path,_body,cost,_write,reserve)=>{
    reserve(cost);
    return {documents:[row('songLibrary/excluded',{})]};
  }}),/Unexpected targeted document/);
});

test('read-only transport refreshes once, budgets retries and rejects a commit by default',async()=>{
  let failures=0;
  const credentials=[];
  const q=transport(project,{reads:3,calls:3,credentials:(_,force)=>{
    credentials.push(force);return {value:'synthetic-only',expires:Date.now()+600000};
  },wait:async()=>{},fetcher:async()=>++failures===1?new Response('',{status:401}):Response.json({documents:[]})});
  await q('/guides',undefined,1);
  assert.deepEqual(credentials,[false,true]);
  await assert.rejects(q(':commit',{writes:[]}),/cannot commit/);
  await assert.rejects(q('/guides',undefined,2),/Budget exhausted/);
});

test('legacy IDs, ownership, formats and explicit incompatibilities pass through the real Worker validator',()=>{
  const guide={id:'Flow_v1',title:'Old Flow',ownerUsername:'SSG OFFICER',visibility:'PUBLIC',
    sections:[{id:'SEC_a',title:'A',items:[{id:'ITM_a',title:'Cue',trt:'2:00'}]}],standaloneItems:[],entryOrder:['section:SEC_a']};
  const value=input=>Array.isArray(input)?{arrayValue:{values:input.map(value)}}:
    typeof input==='object'?{mapValue:{fields:Object.fromEntries(Object.entries(input).map(([key,child])=>[key,value(child)]))}}:typed(input);
  const fields=value(guide).mapValue.fields;
  assert.deepEqual(classify(row('guides/Flow_v1',fields),demo).map(r=>r.category),['guide-seed-compatible','legacy-flow-missing-type']);
  assert.equal(classify(row('guides/Flow_v1',{...fields,createdAt:{timestampValue:now}}),demo)[0].category,'checkpoint-would-convert-field-type');
  assert.equal(classify(row('guides/Flow_v1',{...fields,_liveCheckpoint:{mapValue:{fields:{}}}}),demo)[0].blocking,true);
  assert.equal(classify(row('users/admin',{role:typed('Admin')}),demo)[0].blocking,true);
  const sequence={id:'SEQ_v1',type:'PROGRAM_SEQUENCE',title:'Old Sequence',sections:[{id:'SEC_seq',title:'TAKE',items:[{id:'ITM_seq',notes:'Old script'}]}]};
  assert.equal(classify(row('guides/SEQ_v1',value(sequence).mapValue.fields),demo)[0].category,'guide-seed-compatible');
  const recovered=SSGLiveModel.guide(seed(guide,guide.id),guide);
  assert.equal(recovered.id,guide.id);
  assert.equal(recovered.ownerUsername,guide.ownerUsername);
  assert.equal(recovered.sections[0].items[0].trt,'2:00');
});

test('actual v1 adapter can replace a newer checkpoint with an older editor view',async()=>{
  const original=execFileSync('git',['show',v1+':firebase-adapter.js'],{encoding:'utf8'});
  let saved={id:'v1',title:'Newer V2',type:'PROGRAM_FLOW',_liveCheckpoint:{revision:7},sections:[]};
  const auth=()=>({currentUser:{uid:'synthetic',email:'test@example.invalid'},onAuthStateChanged:cb=>cb()});
  auth.GoogleAuthProvider=class {setCustomParameters(){}};
  const firestore=()=>({collection:name=>({doc:()=>({
    get:async()=>({exists:true,id:'v1',data:()=>name==='users'?{role:'officer'}:saved}),
    set:async value=>{saved=structuredClone(value);}
  })})});
  const context={window:{},firebase:{apps:[{}],auth,firestore},crypto,console};
  runInNewContext(original,context);
  const invoke=(method,args)=>new Promise((resolve,reject)=>context.window.google.script.run
    .withSuccessHandler(resolve).withFailureHandler(reject).apiCall(method,args));
  assert.equal((await invoke('getGuide',['v1'])).title,'Newer V2');
  await invoke('saveGuide',[{id:'v1',title:'Stale V1 editor view',sections:[]}]);
  assert.equal(saved._liveCheckpoint,undefined);
  assert.equal(saved.title,'Stale V1 editor view');
  const safe={v2TouchedProduction:false,allV2ClientsQuiesced:true,allPendingEditsReconciled:true,v1ArtifactVerified:true,
    originalRulesVerified:true,originalIndexesVerified:true};
  assert.equal(rollbackMode(safe),'V1_REVERT_PERMITTED');
  assert.equal(rollbackMode({...safe,v2TouchedProduction:true}),'MAINTENANCE_AND_V2_RECOVERY');
  assert.equal(rollbackMode({...safe,allPendingEditsReconciled:false}),'MAINTENANCE_AND_V2_RECOVERY');
});

test('production Hosting association requires the existing exact site',()=>{
  const reply={status:'success',result:{sites:[{name:'projects/123/sites/ssgoperate',defaultUrl:'https://ssgoperate.web.app'}]}};
  verifyHostingProject(reply);
  assert.throws(()=>verifyHostingProject({status:'success',result:[]}),/not verified/);
  reply.result.sites[0].defaultUrl='https://other.web.app';
  assert.throws(()=>verifyHostingProject(reply),/not verified/);
});

test('production package and release evidence fail closed on target, quota, freshness and bytes',async t=>{
  const dir=temp(t);
  assert.throws(()=>validateTargets({...settings,staging:{...staging,site}},/target/));
  buildPackage(dir,settings);
  const wrangler=load(join(dir,'wrangler.json'));
  assert.equal(wrangler.vars.FIREBASE_PROJECT,project);
  assert.equal(wrangler.vars.FRONTEND_ORIGIN,new URL(site).origin);
  assert.equal(wrangler.name,'ssg-operate-v2-production');
  assert.equal(wrangler.migrations[0].new_sqlite_classes[0],'LiveProgram');
  for(const name of ['worker/index.mjs','live-model.js','public/index.html','public/firebase-adapter.js']){
    const src=name.replace(/^public\//,'');
    assert.equal(sha(readFileSync(join(dir,name))),sha(execFileSync('git',['show',application+':'+src])));
  }
  assert.equal(load(join(dir,'firebase.json')).hosting.site,'ssgoperate');
  assert.equal(load(join(dir,'firebase.json')).firestore.rules,'firestore.step4.rules');
  const manifest=load(join(dir,'frontend-manifest.json'));
  await verifyAssets(manifest,url=>{
    const name=decodeURIComponent(url.pathname.slice(new URL(site).pathname.length))||'index.html';
    return new Response(readFileSync(join(dir,'public',name)));
  });
  await assert.rejects(verifyAssets(manifest,()=>new Response('stale')),/asset mismatch/);
  const evidence=load(new URL('../production/release-evidence.example.json',import.meta.url));
  for(const key of Object.keys(evidence))if(evidence[key]===false)evidence[key]=true;
  for(const key of Object.keys(evidence.quota))evidence.quota[key]={usedPercent:20,projectedPercent:50};
  const revision='a'.repeat(40), manifestSha='b'.repeat(64), metadataSha='c'.repeat(64), reviewSha='d'.repeat(64);
  const worker=validateTargets(settings), accountId=settings.production.accountId;
  Object.assign(evidence,{authorization:'OWNER AUTHORIZES CONTROLLED PRODUCTION RELEASE',preparation:revision,
    backupSha256:manifestSha,metadataSha256:metadataSha,reviewSha256:reviewSha,productionWorker:worker,
    productionAccountId:accountId,checkedAt:new Date().toISOString()});
  evidence.durableObjectErrorDisposition='OWNER REVIEWED HISTORICAL ERRORS AND ACCEPTS RESIDUAL UNCERTAINTY';
  const opts={evidence,revision,manifestSha,metadataSha,reviewSha,worker,accountId};
  requireRelease(opts);
  assert.throws(()=>requireRelease({...opts,evidence:{...evidence,editsFrozen:false}}),/editsFrozen/);
  assert.throws(()=>requireRelease({...opts,evidence:{...evidence,checkedAt:now}}),/Refresh/);
  assert.throws(()=>requireRelease({...opts,evidence:{...evidence,backupCoverage:'recursive'}}),/evidence mismatch/);
  assert.throws(()=>requireRelease({...opts,evidence:{...evidence,excludedDataProtectionAccepted:false}}),/excludedDataProtectionAccepted/);
  evidence.quota.firestoreReads.projectedPercent=80;
  assert.throws(()=>requireRelease(opts),/firestoreReads/);
});

test('unknown egress requires an explicit owner acceptance and preserves every other quota gate',()=>{
  const evidence=load(new URL('../production/release-evidence.example.json',import.meta.url));
  for(const key of Object.keys(evidence.quota))evidence.quota[key]={usedPercent:10,projectedPercent:20};
  evidence.quota.firestoreEgress=null;
  assert.throws(()=>requireQuotaClearance(evidence),/Durable Object errors/);
  evidence.durableObjectErrorsReviewed=true;
  assert.throws(()=>requireQuotaClearance(evidence),/owner disposition/);
  evidence.durableObjectErrorDisposition='OWNER REVIEWED HISTORICAL ERRORS AND ACCEPTS RESIDUAL UNCERTAINTY';
  assert.throws(()=>requireQuotaClearance(evidence),/firestoreEgress/);
  evidence.egressException={authorization:'OWNER ACCEPTS UNKNOWN FIRESTORE EGRESS FOR PRODUCTION OPERATIONS',
    reason:'NO_MATCHING_EGRESS_SERIES',stopConditionsAccepted:false};
  assert.throws(()=>requireQuotaClearance(evidence),/stop conditions/);
  evidence.egressException.stopConditionsAccepted=true;
  requireQuotaClearance(evidence);
  const previous=evidence.egressException.authorization;
  evidence.egressException.authorization='OWNER ACCEPTS UNKNOWN FIRESTORE EGRESS FOR ONE RESTRICTED PILOT';
  assert.throws(()=>requireQuotaClearance(evidence),/Explicit owner acceptance/);
  evidence.egressException.authorization=previous;
  evidence.quota.firestoreEgress={usedPercent:0,projectedPercent:0};
  assert.throws(()=>requireQuotaClearance(evidence),/must remain unknown/);
  delete evidence.quota.firestoreEgress;
  assert.throws(()=>requireQuotaClearance(evidence),/must remain unknown/);
  evidence.quota.firestoreEgress=null;
  evidence.quota.doDuration.projectedPercent=80;
  assert.throws(()=>requireQuotaClearance(evidence),/doDuration/);
});

test('release quota planning preserves unknown observations and guards proxy bounds',async()=>{
  const {quota}=await import('../production/release-quota.mjs');
  const evidence={quota:structuredClone(quota),durableObjectErrorsReviewed:true,
    durableObjectErrorDisposition:'OWNER REVIEWED HISTORICAL ERRORS AND ACCEPTS RESIDUAL UNCERTAINTY',
    egressException:{authorization:'OWNER ACCEPTS UNKNOWN FIRESTORE EGRESS FOR PRODUCTION OPERATIONS',
      reason:'NO_MATCHING_EGRESS_SERIES',stopConditionsAccepted:true}};
  requireQuotaClearance(evidence);
  for(const metric of ['workerCpu','firestoreWrites','firestoreDeletes'])assert.equal(quota[metric].usedPercent,null);
  assert.equal(quota.firestoreEgress,null);
  evidence.quota.workerCpu.projectedPercent=20;
  assert.throws(()=>requireQuotaClearance(evidence),/workerCpu/);
  evidence.quota.workerCpu.projectedPercent=31.9;
  evidence.quota.firestoreDeletes.displayedPercent=10;
  assert.throws(()=>requireQuotaClearance(evidence),/firestoreDeletes/);
});

test('read-only metadata masks identity secrets and pins the original project',async()=>{
  const methods=[];
  const metadata=await capture({calls:8,authToken:()=> 'synthetic-only',request:async(url,options)=>{
    methods.push(options.method||'GET');
    assert(url.includes('/'+project));
    if(url.includes('/releases/'))return Response.json({name:'release',rulesetName:'projects/'+project+'/rulesets/abc'});
    if(url.includes('/rulesets/'))return Response.json({name:'ruleset',source:{files:[{name:'firestore.rules',content:'rules_version = "2";'}]}});
    if(new URL(url).pathname.endsWith('/indexes'))return Response.json({indexes:[{state:'READY'}]});
    if(url.includes('/fields?')){
      assert.equal(new URL(url).searchParams.get('filter'),'indexConfig.usesAncestorConfig=false OR ttlConfig:*');
      return Response.json({fields:[{name:'override'}]});
    }
    if(url.includes('/defaultSupportedIdpConfigs/')){
      assert.equal(new URL(url).pathname,'/v2/projects/'+project+'/defaultSupportedIdpConfigs/google.com');
      assert.equal(new URL(url).searchParams.get('fields'),'enabled');
      return Response.json({enabled:true,clientSecret:'synthetic-ignored'});
    }
    if(url.includes('/config?')){
      assert.equal(new URL(url).pathname,'/v2/projects/'+project+'/config');
      assert.equal(new URL(url).searchParams.get('fields'),
        'name,authorizedDomains,signIn(allowDuplicateEmails,anonymous(enabled),email(enabled,passwordRequired)),mfa(state)');
      return Response.json({authorizedDomains:['example.invalid'],signIn:{anonymous:{enabled:true}},other:'synthetic-ignored'});
    }
    return Response.json({name:'projects/'+project+'/databases/(default)',locationId:'sample'});
  }});
  assert.equal(methods.length,7);
  assert(methods.every(method=>method==='GET'));
  assert.equal(metadata.identity.googleEnabled,true);
  assert.equal(metadata.identity.source,'identity-toolkit-api');
  assert(!JSON.stringify(metadata).includes('synthetic-ignored'));
});

test('metadata HTTP 400 identifies the endpoint without exposing the provider response',async()=>{
  const sensitive='private-fixture-token-and-record';
  await assert.rejects(capture({calls:7,authToken:()=>sensitive,request:async url=>{
    if(url.includes('/releases/'))return Response.json({rulesetName:'projects/'+project+'/rulesets/abc'});
    if(url.includes('/fields?'))return Response.json({error:{message:sensitive}},{status:400});
    return Response.json({});
  }}),{message:'Read-only configuration metadata request failed at Firestore fields with HTTP 400'});
});

test('metadata fallback records owner confirmation only for Auth HTTP 403',async()=>{
  const confirmation={project,ownerConfirmed:true,googleEnabled:true,authorizedDomains:['example.invalid'],
    anonymousEnabled:false,emailEnabled:null,passwordRequired:null,allowDuplicateEmails:false,mfaState:null,secret:'ignore'};
  const run=(path,status,settings)=>{
    let confirms=0;
    const result=capture({calls:8,authToken:()=> 'synthetic',confirmAuth:async()=>{confirms++;return settings;},
      request:async url=>{
        if(url.includes(path))return Response.json({error:'private error body'},{status});
        if(url.includes('/releases/'))return Response.json({rulesetName:'projects/'+project+'/rulesets/abc'});
        if(url.includes('/config?'))return Response.json({});
        return Response.json({name:'projects/'+project+'/databases/(default)'});
      }});
    return {result,confirms:()=>confirms};
  };
  for(const endpoint of ['/config?','/defaultSupportedIdpConfigs/']){
    const denied=run(endpoint,403,confirmation);
    const {identity}=await denied.result;
    assert.equal(denied.confirms(),1);
    assert.equal(identity.source,'owner-confirmed-firebase-console');
    assert.equal(identity.googleEnabled,true);
    assert.deepEqual(identity.authorizedDomains,['example.invalid']);
    assert.equal(identity.emailEnabled,null);
    assert(!Object.hasOwn(identity,'secret'));
  }
  const invalid=run('/config?',403,{...confirmation,ownerConfirmed:false});
  await assert.rejects(invalid.result,/Invalid owner-confirmed|invalid owner-confirmed/);
  const wrongProject=run('/config?',403,{...confirmation,project:'another-project'});
  await assert.rejects(wrongProject.result,/invalid owner-confirmed/);
  for(const [path,status] of [['/indexes',403],['/config?',400]]){
    const denied=run(path,status,confirmation);
    await assert.rejects(denied.result,new RegExp('HTTP '+status));
    assert.equal(denied.confirms(),0);
  }
});

test('isolated Firestore REST backup and create-only recovery restrict coverage and preserve typed values',
  {skip:process.env.SSG_PRODUCTION_EMULATOR!=='1'},async t=>{
  const dir=temp(t), request=transport(demo,{local:true,reads:2500,calls:2500});
  const cohort='fixture_'+crypto.randomUUID().replaceAll('-','');
  const key='guides/'+cohort;
  const name=prefix(demo)+'/'+key;
  const fields={big:{integerValue:'9223372036854775807'},time:{timestampValue:now},bytes:{bytesValue:'YWJj'},
    label:typed('Legacy synthetic'),reference:{referenceValue:prefix(demo)+'/'+key}};
  await request(':commit',{writes:[{update:{name,fields},currentDocument:{exists:false}}]},0,true);
  const result=await backup({dir,projectId:demo,request});
  assert.equal(result.manifest.completeDatabase,false);
  const found=result.manifest.pages.flatMap(page=>load(join(dir,page.file))).find(doc=>doc.name===name);
  assert.deepEqual(found.fields,fields);
  await request(':commit',{writes:[{delete:name,currentDocument:{updateTime:found.updateTime}}]},0,true);
  const restoreOptions={dir,source:demo,target:demo,expected:result.digest,request};
  assert.equal((await restore(restoreOptions)).missing,1);
  assert.equal(await request('/'+key,undefined,1),null);
  assert.equal((await restore({...restoreOptions,apply:true,maxWrites:1})).created,1);
  assert.deepEqual((await request('/'+key,undefined,1)).fields,fields);
  await request(':commit',{writes:[{update:{name,fields:{...fields,label:typed('Newer permanent edit')}}}]},0,true);
  assert.equal((await restore({...restoreOptions,apply:true,maxWrites:1})).created,0);
  assert.equal((await request('/'+key,undefined,1)).fields.label.stringValue,'Newer permanent edit');
});

test('maintenance rules stop client edits while a synthetic recovery principal can inspect records',
  {skip:process.env.SSG_PRODUCTION_EMULATOR!=='1'},async()=>{
  const {createRequire}=await import('node:module');
  const require=createRequire(import.meta.url);
  const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
  const {doc,getDoc,setDoc}=require('firebase/firestore');
  const env=await initializeTestEnvironment({projectId:'demo-ssg-preparation-freeze',
    firestore:{host:'127.0.0.1',port:8187,rules:readFileSync(new URL('../production/freeze.rules',import.meta.url),'utf8')}});
  try{
    await env.withSecurityRulesDisabled(async context=>{
      await setDoc(doc(context.firestore(),'guides','synthetic'),{title:'Preserve this checkpoint'});
    });
    const officer=env.authenticatedContext('synthetic-officer').firestore();
    await assertFails(setDoc(doc(officer,'guides','synthetic'),{title:'Stale edit'}));
    await assertFails(getDoc(doc(officer,'guides','synthetic')));
    await env.withSecurityRulesDisabled(async context=>{
      assert.equal((await getDoc(doc(context.firestore(),'guides','synthetic'))).data().title,'Preserve this checkpoint');
    });
  }finally{await env.cleanup();}
});
