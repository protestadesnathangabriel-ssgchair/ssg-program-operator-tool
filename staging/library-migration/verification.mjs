import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,existsSync,fsyncSync,lstatSync,openSync,readFileSync,realpathSync,
  linkSync,renameSync,unlinkSync,writeFileSync,constants} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {digest} from './firestore.mjs';
import {verify,validateJournal,validatePlan} from './workflow.mjs';

const byteDigest=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonicalOutput=path=>join(realpathSync(dirname(resolve(path))),basename(path));
function atomic(path,value,replace){
  const temp=path+'.'+randomUUID()+'.tmp';
  try{
    const fd=openSync(temp,'wx',0o600);
    try{writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fsyncSync(fd);}finally{closeSync(fd);}
    if(replace)renameSync(temp,path);
    else linkSync(temp,path);
    const directory=openSync(dirname(path),'r');
    try{fsyncSync(directory);}finally{closeSync(directory);}
  }finally{
    try{unlinkSync(temp);}catch(error){if(error.code!=='ENOENT')throw error;}
  }
}

function checkpointAt(path,binding,plan){
  let raw;
  try{
    if(!lstatSync(path).isFile())throw Error('Checkpoint must be a regular file');
    raw=readFileSync(path,'utf8');
  }catch(error){
    if(error.code==='ENOENT')return {binding,rows:[]};
    throw error;
  }
  let parsed;
  try{parsed=JSON.parse(raw);}catch{throw Error('Invalid verification checkpoint JSON');}
  const {data,checksum}=parsed||{};
  if(!data||digest(data)!==checksum||!Array.isArray(data.rows))throw Error('Corrupt verification checkpoint');
  if(digest(data.binding)!==digest(binding))throw Error('Verification checkpoint plan, journal or project mismatch');
  if(data.rows.length>plan.create.length+plan.collisions.length)throw Error('Invalid verification cursor');
  for(const [index,row] of data.rows.entries()){
    const creation=plan.create[index];
    const expected=creation||plan.collisions[index-plan.create.length];
    const valid=creation
      ? row?.kind==='verified'||row?.kind==='issue'&&typeof row.status==='string'&&typeof row.found==='boolean'
      : row?.kind==='collision'&&typeof row.unchanged==='boolean';
    if(!valid||row.key!==expected.key)throw Error('Invalid verification row');
  }
  return data;
}

export async function runVerification({planPath,journalPath,checkpointPath,outPath,source,destination,quota,db,
  progress=entry=>console.error(JSON.stringify(entry)),intervalMs=30000}){
  const planFile=realpathSync(planPath), journalFile=realpathSync(journalPath);
  const out=canonicalOutput(outPath), checkpoint=canonicalOutput(checkpointPath||out+'.checkpoint.json');
  const lockPaths=[journalFile+'.verify.lock',checkpoint+'.lock'];
  if(new Set([planFile,journalFile,checkpoint,out,...lockPaths,journalFile+'.lock']).size!==7)
    throw Error('Plan, journal, checkpoint, report and lock paths must be distinct');
  const handles=[];
  try{
    for(const lock of lockPaths){
      const fd=openSync(lock,constants.O_CREAT|constants.O_RDWR|constants.O_NOFOLLOW,0o600);
      handles.push(fd);
      // The helper inherits the same open file description, held until the parent closes it.
      try{execFileSync('flock',['--nonblock','3'],{stdio:['ignore','ignore','ignore',fd]});}
      catch(error){
        if(error.status===1)throw Error('Verification already running for this journal or checkpoint');
        throw Error('Could not acquire verification lock using flock');
      }
    }
    if(existsSync(out))throw Error('Verification report already exists');
    if(existsSync(journalFile+'.lock'))throw Error('Migration journal is locked. Finish migration before verifying.');
    const planBytes=readFileSync(planFile),journalBytes=readFileSync(journalFile);
    const plan=JSON.parse(planBytes),journal=JSON.parse(journalBytes);
    const binding={version:1,source,destination,planDigest:digest(plan),
      planBytes:byteDigest(planBytes),journalDigest:byteDigest(journalBytes)};
    validatePlan(plan,source,destination,binding.planDigest);
    validateJournal(journal,plan);
    const state=checkpointAt(checkpoint,binding,plan);
    const total=plan.create.length+plan.collisions.length;
    let interrupted=false;
    const stop=()=>{interrupted=true;};
    const checkInputs=()=>{
      if(existsSync(journalFile+'.lock')||byteDigest(readFileSync(planFile))!==binding.planBytes||
        byteDigest(readFileSync(journalFile))!==binding.journalDigest)
        throw Error('Plan or journal changed during verification. Previous results are bound to the original files.');
    };
    const report=()=>{
      const result={verified:[],issues:[],collisions:[]};
      for(const {kind,key,...row} of state.rows){
        if(kind==='verified')result.verified.push(key);
        else if(kind==='issue')result.issues.push({key,...row});
        else result.collisions.push({key,...row});
      }
      return result;
    };
    const show=()=>{
      const result=report();
      progress({verificationProgress:true,verified:result.verified.length,
        issues:result.issues.length+result.collisions.filter(row=>!row.unchanged).length,
        remaining:total-state.rows.length,percentage:total?Number((100*state.rows.length/total).toFixed(2)):100,
        readBudgetLeft:quota.reads});
    };
    const save=()=>atomic(checkpoint,{checksum:digest(state),data:state},true);
    process.on('SIGINT',stop);
    process.on('SIGTERM',stop);
    const timer=setInterval(show,intervalMs);
    try{
      show();
      while(state.rows.length<total){
        if(interrupted)throw Error('Verification interrupted. Resume with the same checkpoint.');
        const index=state.rows.length;
        const creation=plan.create[index];
        const partial=await verify({create:creation?[creation]:[],
          collisions:creation?[]:[plan.collisions[index-plan.create.length]]},journal,db);
        if(partial.verified.length)state.rows.push({kind:'verified',key:creation.key});
        else if(partial.issues.length)state.rows.push({kind:'issue',...partial.issues[0]});
        else state.rows.push({kind:'collision',...partial.collisions[0]});
        if(state.rows.length%100===0){checkInputs();save();}
      }
      if(interrupted)throw Error('Verification interrupted. Resume with the same checkpoint.');
    }finally{
      clearInterval(timer);
      process.off('SIGINT',stop);
      process.off('SIGTERM',stop);
      try{checkInputs();save();}finally{show();}
    }
    const result=report();
    atomic(out,result,false);
    return result;
  }finally{for(const fd of handles)closeSync(fd);}
}
