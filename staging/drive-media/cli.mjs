import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import {readFileSync,openSync,closeSync,fsyncSync,writeFileSync,renameSync,linkSync,unlinkSync,statSync,realpathSync} from 'node:fs';
import {dirname,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {scan,initialState,summary,reconcile,documents,driveSource} from './indexer.mjs';
import {firestore,validateProject,Quota,digest,fingerprint,validateKey} from '../library-migration/firestore.mjs';
import {buildMediaPlan,estimatedBytes} from './planning.mjs';
import {validatePlan,validateJournal,migrate,verify,rollback} from '../library-migration/workflow.mjs';

const read=path=>JSON.parse(readFileSync(path,'utf8'));
function privatePath(path){
  const dir=realpathSync(dirname(resolve(path)));
  const from=relative(process.cwd(),dir);
  if((!isAbsolute(from)&&from!=='..'&&!from.startsWith('../'))||(statSync(dir).mode&0o077))
    throw Error('Use a private directory outside the repository');
  return resolve(dir,resolve(path).split('/').at(-1));
}
function write(path,value,replace=false){
  const temporary=path+'.'+randomUUID()+'.tmp';
  try{
    const fd=openSync(temporary,'wx',0o600);
    try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd);}finally{closeSync(fd);}
    if(replace)renameSync(temporary,path);
    else linkSync(temporary,path);
    const dir=openSync(dirname(path),'r');
    try{fsyncSync(dir);}finally{closeSync(dir);}
  }finally{try{unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}}
}
function load(path,fallback){
  try{return read(path);}catch(error){if(error.code!=='ENOENT')throw error;return fallback();}
}
async function locked(path,action){
  const lock=path+'.lock';
  closeSync(openSync(lock,'wx',0o600));
  try{return await action();}finally{unlinkSync(lock);}
}
function drive(){
  let token,expires=0;
  return async(path,query)=>{
    if(Date.now()>=expires){
      try{
        token=execFileSync('gcloud',['auth','application-default','print-access-token'],{
          encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000
        }).trim();
      }catch{throw Error('Use approved Drive metadata-only ADC in Cloud Shell');}
      if(!token)throw Error('Missing Drive OAuth token');
      expires=Date.now()+240000;
    }
    return fetch('https://www.googleapis.com/drive/v3/files'+path+'?'+new URLSearchParams(query),{
      headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)
    });
  };
}
const commands={
  scan:['index','max-requests','max-records'],
  summary:['index'],
  changes:['previous','index','out'],
  plan:['index','destination','out','max-reads','used-reads','used-storage'],
  apply:['index','destination','plan','journal','approve','max-reads','max-writes','used-reads','used-writes','used-storage'],
  verify:['destination','plan','journal','out','max-reads','used-reads'],
  rollback:['destination','plan','journal','approve-rollback','max-reads','max-writes','used-reads','used-writes']
};
async function run(command,args){
  const required=commands[command];
  if(!required)throw Error('Expected scan, summary, changes, plan, apply, verify, or rollback');
  const {values:o}=parseArgs({args,options:Object.fromEntries(required.map(key=>[key,{type:'string'}]))});
  if(!required.every(key=>o[key]))throw Error('Required flags '+required.map(key=>'--'+key).join(' '));
  for(const key of ['index','previous','out','plan','journal'])if(o[key])o[key]=privatePath(o[key]);
  const number=(key,min,max)=>{
    if(!/^\d+$/.test(o[key])||Number(o[key])<min||Number(o[key])>max)throw Error('Invalid --'+key);
    return Number(o[key]);
  };
  if(command==='scan')return locked(o.index,async()=>{
    const state=load(o.index,initialState);
    try{await scan(state,{get:drive(),save:()=>write(o.index,state,true),
      maxRequests:number('max-requests',1,100000),maxRecords:number('max-records',1,100000)});}
    finally{console.log(JSON.stringify(summary(state)));}
  });
  if(command==='summary'){console.log(JSON.stringify(summary(read(o.index))));return;}
  if(command==='changes'){
    const diff=reconcile(read(o.previous),read(o.index));
    write(o.out,diff);
    console.log(JSON.stringify({added:diff.added.length,updated:diff.updated.length,unobserved:diff.unobserved.length,
      unavailableFolders:diff.unavailableFolders}));
    return;
  }
  validateProject(o.destination,'destination',false);
  const readBudget=40000-number('used-reads',0,50000);
  const writeBudget=o['max-writes']?16000-number('used-writes',0,20000):0;
  const reads=number('max-reads',1,40000), writes=o['max-writes']?number('max-writes',1,16000):0;
  if(reads>readBudget||writes>writeBudget)throw Error('Requested budget would violate the 20% reserve');
  const quota=new Quota(reads,writes);
  const destination=firestore(o.destination,'destination',{quota});
  const storage=()=>Math.floor(0.8*1024**3)-number('used-storage',0,1024**3);
  if(command==='plan'){
    const index=read(o.index);
    const plan=await buildMediaPlan(index,o.destination,destination.list('mediaLibrary',100,{includeFields:true}));
    write(o.out,plan);
    console.log(JSON.stringify({approval:digest(plan),creates:plan.create.length,collisions:plan.collisions.length,aliasCollisions:plan.aliasCollisions.length,
      estimatedStorageBytes:plan.estimatedStorageBytes,storageFits:plan.estimatedStorageBytes<=storage(),
      unavailableFolders:index.unavailable.length}));
    return;
  }
  const plan=read(o.plan);
  validatePlan(plan,driveSource,o.destination,o.approve||o['approve-rollback']||digest(plan));
  if([...plan.create,...plan.collisions].some(row=>!row.key.startsWith('mediaLibrary/')))throw Error('Plan must be media-only');
  if(!Array.isArray(plan.aliasCollisions)||plan.aliasCollisions.some(row=>
    validateKey(row.sourceKey)[0]!=='mediaLibrary'||validateKey(row.destinationKey)[0]!=='mediaLibrary'))
    throw Error('Invalid media alias collisions');
  if(command==='verify'){
    const journal=read(o.journal);
    validateJournal(journal,plan);
    const result=await verify(plan,journal,destination);
    for(const alias of plan.aliasCollisions){
      const document=await destination.get(alias.destinationKey);
      result.collisions.push({...alias,unchanged:Boolean(document&&fingerprint(document)===alias.destinationHash)});
    }
    write(o.out,result);
    console.log(JSON.stringify({verified:result.verified.length,issues:result.issues.length,
      changedCollisions:result.collisions.filter(row=>!row.unchanged).length}));
    if(result.issues.length||result.collisions.some(row=>!row.unchanged))process.exitCode=2;
    return;
  }
  await locked(o.journal,async()=>{
    const journal=load(o.journal,()=>{
      if(command!=='apply')throw Error('Original journal required');
      const initial={version:1,plan:digest(plan),destination:o.destination,records:{}};
      write(o.journal,initial);
      return initial;
    });
    validateJournal(journal,plan);
    const context={destination,quota,batchSize:Math.min(5,writes),save:()=>write(o.journal,journal,true)};
    if(command==='apply'){
      const index=read(o.index);
      if(digest(index)!==plan.indexDigest)throw Error('Use the exact approved index');
      const docs=documents(index);
      const remaining=plan.create.filter(({key})=>!journal.records[key]||journal.records[key].status==='pending')
        .map(({key})=>estimatedBytes(docs.get(key))).sort((a,b)=>b-a).slice(0,writes);
      if(remaining.reduce((total,bytes)=>total+bytes,0)>storage())throw Error('Estimated storage would violate the 20% reserve');
      await migrate(plan,journal,{...context,source:{get:key=>docs.get(key)}});
    }else await rollback(plan,journal,context);
    const counts={};
    for(const {status} of Object.values(journal.records))counts[status]=(counts[status]||0)+1;
    console.log(JSON.stringify(counts));
    if(counts.unattributed||counts.collision||counts.changed||counts.missing||counts.pending)process.exitCode=2;
  });
}
run(process.argv[2],process.argv.slice(3)).catch(error=>{console.error(error.message);process.exitCode=1;});
