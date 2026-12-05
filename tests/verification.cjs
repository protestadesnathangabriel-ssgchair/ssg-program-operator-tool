const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync,mkdtempSync,existsSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {digest,fingerprint,Quota,firestore,stagingProject}=require('../staging/library-migration/firestore.mjs');
const {runVerification}=require('../staging/library-migration/verification.mjs');

const document={fields:{title:{stringValue:'Synthetic'}},updateTime:'synthetic-time'};
function fixture(count,collisions=0){
  const folder=mkdtempSync(join(tmpdir(),'ssg-verify-'));
  const source='demo-ssg-library-source',destination='demo-ssg-library-dest';
  const rows=Array.from({length:count+collisions},(_,i)=>({key:'songLibrary/synthetic-'+i,hash:fingerprint(document)}));
  const plan={version:1,source,destination,create:rows.slice(0,count),
    collisions:rows.slice(count).map(row=>({...row,destinationHash:row.hash}))};
  const journal={version:1,plan:digest(plan),destination,records:Object.fromEntries(plan.create.map(({key})=>
    [key,{status:'created',updateTime:document.updateTime}]))};
  const f={source,destination,planPath:join(folder,'plan.json'),journalPath:join(folder,'journal.json'),
    checkpointPath:join(folder,'state.json'),outPath:join(folder,'report.json')};
  writeFileSync(f.planPath,JSON.stringify(plan));
  writeFileSync(f.journalPath,JSON.stringify(journal));
  return {f,plan,journal,close:()=>rmSync(folder,{recursive:true,force:true})};
}
const parse=path=>JSON.parse(readFileSync(path,'utf8'));

test('controlled interruption persists batch and tail, resume verifies 17,097 records exactly once',async()=>{
  const {f,close}=fixture(17097);
  try{
    const seen=new Set(),progress=[];
    const quota=new Quota(30000,0);
    const db={async get(key){
      assert(!seen.has(key));
      quota.read(1);
      seen.add(key);
      if(seen.size===100){
        assert(!existsSync(f.checkpointPath));
      }
      if(seen.size===101)assert.equal(parse(f.checkpointPath).data.rows.length,100);
      if(seen.size===146)process.emit('SIGTERM');
      return document;
    }};
    await assert.rejects(runVerification({...f,quota,db,progress:row=>progress.push(row)}),/interrupted/);
    assert.equal(parse(f.checkpointPath).data.rows.length,146);
    assert(!existsSync(f.outPath));
    assert.equal(progress.at(-1).verified,146);
    const planOriginal=readFileSync(f.planPath),journalOriginal=readFileSync(f.journalPath);
    const result=await runVerification({...f,quota,db,progress:row=>progress.push(row)});
    assert.equal(result.verified.length,17097);
    assert.equal(seen.size,17097);
    assert.equal(progress.at(-1).percentage,100);
    assert.equal(progress.at(-1).readBudgetLeft,12903);
    assert.deepEqual(readFileSync(f.planPath),planOriginal);
    assert.deepEqual(readFileSync(f.journalPath),journalOriginal);
  }finally{close();}
});

test('budget stop, corrupted checkpoint and exact plan and journal mismatches',async()=>{
  const {f,close}=fixture(4);
  try{
    const quota=new Quota(2,0),db={async get(){quota.read(1);return document;}};
    const options={...f,quota,db,progress(){}};
    await assert.rejects(runVerification(options),/budget exhausted/);
    assert.equal(parse(f.checkpointPath).data.rows.length,2);
    assert(!existsSync(f.outPath));
    const saved=readFileSync(f.checkpointPath);
    writeFileSync(f.checkpointPath,'{"data":{}}');
    await assert.rejects(runVerification(options),/Corrupt/);
    writeFileSync(f.checkpointPath,saved);
    for(const file of [f.journalPath,f.planPath]){
      const original=readFileSync(file);
      writeFileSync(file,original.toString()+'\n');
      await assert.rejects(runVerification(options),/mismatch/);
      writeFileSync(file,original);
    }
  }finally{close();}
});

test('kernel lock blocks competing verification and releases while lockfile remains',async()=>{
  const {f,close}=fixture(1);
  try{
    let release;
    let start;
    const ready=new Promise(resolve=>{start=resolve;});
    const progress=[];
    const options={...f,quota:new Quota(10,0),intervalMs:5,db:{async get(){
      start();
      return new Promise(resolve=>{release=()=>resolve(document);});
    }},progress:row=>progress.push(row)};
    const first=runVerification(options);
    await ready;
    try{
      await assert.rejects(runVerification({...options,outPath:f.outPath+'.other'}),/already running/);
      await new Promise(resolve=>setTimeout(resolve,25));
      assert(progress.length>1);
      assert(progress.every(row=>row.remaining===1));
    }
    finally{release();}
    await first;
    assert(existsSync(f.journalPath+'.verify.lock'));
    await runVerification({...options,outPath:f.outPath+'.other',db:{async get(){throw Error('must not reread');}}});
  }finally{close();}
});

test('authentication refresh, missing docs, updateTime mismatch, field changes and collisions',async()=>{
  const {f,close}=fixture(4,1);
  try{
    const quota=new Quota(10,0);
    const calls=[];
    const destination=firestore(stagingProject,'destination',{quota,wait:async()=>{},credentials:(_,force)=>({
      token:force?'fresh':'expired',expires:Date.now()+300000
    }),transport:async(url,init)=>{
      assert.equal(init.method,'GET');
      calls.push(url);
      if(init.headers.Authorization==='Bearer expired')return Response.json({}, {status:401});
      if(url.endsWith('-1'))return Response.json({}, {status:404});
      if(url.endsWith('-2'))return Response.json({...document,updateTime:'different'});
      if(url.endsWith('-3')||url.endsWith('-4'))return Response.json({...document,fields:{title:{stringValue:'Other'}}});
      return Response.json(document);
    }});
    const progress=[];
    const result=await runVerification({...f,db:destination,quota,progress:row=>progress.push(row)});
    assert.equal(result.verified.length,1);
    assert.equal(result.issues.length,3);
    assert.equal(result.issues[0].found,false);
    assert.equal(result.collisions[0].unchanged,false);
    assert.equal(progress.at(-1).issues,4);
    assert.equal(calls.length,6);
    assert.equal(quota.reads,4);
    assert.equal(quota.writes,0);
    assert.deepEqual(parse(f.outPath),result);
  }finally{close();}
});
