const test=require('node:test');
const assert=require('node:assert/strict');
const {firestore,Quota,digest,fingerprint,productionProject,stagingProject}=require('../staging/library-migration/firestore.mjs');
const {migrate,validateJournal}=require('../staging/library-migration/workflow.mjs');
const reply=(body,status=200)=>Response.json(body,{status});
const key='songLibrary/synthetic';
const record={fields:{title:{stringValue:'Synthetic'}}};
const time='2026-01-02T00:00:00Z';
const plan={version:1,source:productionProject,destination:stagingProject,
  create:[{key,hash:fingerprint(record)}],collisions:[]};
const makeJournal=()=>({version:1,plan:digest(plan),destination:stagingProject,records:{}});
function mock(budget,overrides={}){
  const tokens=[], calls=[];
  const options={quota:budget,wait:async()=>{},now:()=>100000,
    credentials(project,force){
      tokens.push({project,force});
      return {token:force?'refreshed':'initial',expires:300000};
    },
    transport:async (url,init)=>{calls.push({url,init});return reply(record);},
    ...overrides};
  return {tokens,calls,source:firestore(productionProject,'source',options),destination:firestore(stagingProject,'destination',options)};
}
test('source and destination refresh independently on 401 during one migration',async()=>{
  const quota=new Quota(10,2);
  let reads=0,writes=0;
  const {source,destination,tokens}=mock(quota,{transport:async(url,init)=>{
    const auth=init.headers.Authorization;
    if(url.includes(productionProject)){
      assert.equal(init.method,'GET');
      reads++;
      return auth==='Bearer initial'?reply({},401):reply(record);
    }
    if(init.method==='GET')return reply({},404);
    writes++;
    assert.deepEqual(JSON.parse(init.body).writes[0].currentDocument,{exists:false});
    return auth==='Bearer initial'?reply({},401):reply({writeResults:[{updateTime:time}]});
  }});
  const journal=makeJournal();
  await migrate(plan,journal,{source,destination,quota,batchSize:1,save(){}});
  assert.equal(journal.records[key].status,'created');
  assert.deepEqual(tokens,[{project:stagingProject,force:false},{project:productionProject,force:false},
    {project:productionProject,force:true},{project:stagingProject,force:true}]);
  assert.equal(reads,2);
  assert.equal(writes,2);
  assert.equal(quota.reads,7);
  assert.equal(quota.writes,1);
});

test('expiry refresh and a repeated 401 are bounded',async()=>{
  let now=100000;
  const quota=new Quota(5,1);
  const {source,tokens}=mock(quota,{now:()=>now});
  await source.get(key);
  now=245000;
  await source.get(key);
  assert.equal(tokens.length,2);
  const {source:rejected,tokens:attempts}=mock(quota,{transport:async()=>reply({},401)});
  await assert.rejects(rejected.get(key),/401/);
  assert.equal(attempts.length,2);
  assert.equal(quota.reads,1);
});

test('read connection failure retries within quota while ambiguous commit uses the existing journal',async()=>{
  const quota=new Quota(12,5);
  let sourceAttempts=0, commits=0, persisted=false;
  const {source,destination}=mock(quota,{transport:async(url,init)=>{
    if(url.includes(productionProject)){
      if(++sourceAttempts===1)throw Error('synthetic disconnection');
      return reply(record);
    }
    if(init.method==='GET')return persisted?reply({...record,updateTime:time}):reply({},404);
    commits++;
    persisted=true;
    throw Error('lost receipt');
  }});
  const journal=makeJournal();
  let saved;
  const context={source,destination,quota,batchSize:1,save(){saved=structuredClone(journal);}};
  await assert.rejects(migrate(plan,journal,context),/receipt uncertain/);
  assert.equal(sourceAttempts,2);
  assert.equal(commits,1);
  assert.equal(saved.records[key].status,'pending');
  validateJournal(saved,plan);
  await migrate(plan,saved,{...context,save(){}});
  assert.equal(saved.records[key].status,'unattributed');
  assert.equal(commits,1);
  const {source:limited}=mock(new Quota(1,0),{transport:async()=>{throw Error('offline');}});
  await assert.rejects(limited.get(key),/Read budget exhausted/);
});

test('a pending record absent on resume is created once and confirmed entries stay skipped',async()=>{
  const quota=new Quota(10,5);
  let commits=0, present=false;
  const options={transport:async(url,init)=>{
    if(url.includes(productionProject))return reply(record);
    if(init.method==='GET')return present?reply(record):reply({},404);
    if(++commits===1)throw Error('interrupted before delivery');
    present=true;
    return reply({writeResults:[{updateTime:time}]});
  }};
  const {source,destination}=mock(quota,options);
  const journal=makeJournal();
  let saved;
  const context={source,destination,quota,batchSize:1,save(){saved=structuredClone(journal);}};
  await assert.rejects(migrate(plan,journal,context),/uncertain/);
  validateJournal(saved,plan);
  const resumed=structuredClone(saved);
  await migrate(plan,resumed,{...context,save(){}});
  await migrate(plan,resumed,{...context,save(){}});
  assert.equal(commits,2);
  assert.equal(resumed.records[key].status,'created');
});
