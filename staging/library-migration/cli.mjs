import {parseArgs} from 'node:util';
import {closeSync,fsyncSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync,linkSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {firestore,validateProject,digest,Quota} from './firestore.mjs';
import {inventory,compare,migrate,rollback,validatePlan,validateJournal} from './workflow.mjs';

import {runVerification} from './verification.mjs';

const read=path=>JSON.parse(readFileSync(path,'utf8'));
function save(path,value,replace=false){
  const temporary=path+'.'+randomUUID()+'.tmp';
  const fd=openSync(temporary,'wx',0o600);
  try{writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fsyncSync(fd);}
  finally{closeSync(fd);}
  try{
    if(replace)renameSync(temporary,path);
    else linkSync(temporary,path);
    const directory=openSync(dirname(resolve(path)),'r');
    try{fsyncSync(directory);}finally{closeSync(directory);}
  }finally{
    if(!replace)unlinkSync(temporary);
  }
}
const commands={
  inventory:{required:['role','project','out'],optional:['page','max-reads','delay-ms','local']},
  compare:{required:['source','destination','source-inventory','destination-inventory','out'],optional:['local']},
  migrate:{required:['source','destination','plan','approve','journal','max-reads','max-writes'],optional:['batch','delay-ms','local']},
  verify:{required:['source','destination','plan','journal','out','max-reads'],optional:['checkpoint','delay-ms','local']},
  rollback:{required:['source','destination','plan','approve-rollback','journal','max-reads','max-writes'],optional:['batch','delay-ms','local']}
};
const number=(opts,key,fallback,min,max)=>{
  const raw=opts[key]??String(fallback);
  if(!/^\d+$/.test(raw)||Number(raw)<min||Number(raw)>max)throw Error('Invalid --'+key);
  return Number(raw);
};
async function main(command,args){
  const spec=commands[command];
  if(!spec)throw Error('Expected inventory, compare, migrate, verify, or rollback');
  const {values:opts}=parseArgs({args,options:Object.fromEntries([...spec.required,...spec.optional].map(
    key=>[key,{type:key==='local'?'boolean':'string'}]))});
  if(!spec.required.every(key=>opts[key]))throw Error('Required flags: '+spec.required.map(key=>'--'+key).join(' '));
  const quota=new Quota(number(opts,'max-reads',10000,1,40000),number(opts,'max-writes',0,opts['max-writes']?1:0,16000));
  const delay=number(opts,'delay-ms',250,opts.local?0:250,10000);
  const db=(project,role)=>firestore(project,role,{local:opts.local,quota,delay});
  if(command==='inventory'){
    validateProject(opts.project,opts.role,opts.local);
    const result=await inventory(db(opts.project,opts.role),opts.role,opts.project,number(opts,'page',100,1,250));
    save(opts.out,result);
    console.log('Inventory saved. Records '+result.records.length);
    return;
  }
  validateProject(opts.source,'source',opts.local);
  validateProject(opts.destination,'destination',opts.local);
  if(command==='compare'){
    const plan=compare(read(opts['source-inventory']),read(opts['destination-inventory']),opts.source,opts.destination);
    save(opts.out,plan);
    console.log(JSON.stringify({planDigest:digest(plan),create:plan.create.length,collisions:plan.collisions.length,
      maximumNewWrites:plan.create.length,estimatedMigrationReads:plan.create.length*2,estimatedVerificationReads:plan.create.length+plan.collisions.length}));
    return;
  }
  const destination=db(opts.destination,'destination');
  if(command==='verify'){
    const result=await runVerification({planPath:opts.plan,journalPath:opts.journal,checkpointPath:opts.checkpoint,
      outPath:opts.out,source:opts.source,destination:opts.destination,quota,db:{get:destination.get}});
    console.log(JSON.stringify({verified:result.verified.length,issues:result.issues.length,
      changedCollisions:result.collisions.filter(row=>!row.unchanged).length}));
    if(result.issues.length||result.collisions.some(row=>!row.unchanged))process.exitCode=2;
    return;
  }
  const plan=read(opts.plan);
  validatePlan(plan,opts.source,opts.destination,opts.approve||opts['approve-rollback']||digest(plan));
  const lock=opts.journal+'.lock';
  const lockFd=openSync(lock,'wx',0o600);
  closeSync(lockFd);
  try{
    let journal;
    try{journal=read(opts.journal);}
    catch(error){
      if(error.code!=='ENOENT'||command!=='migrate')throw error;
      journal={version:1,plan:digest(plan),destination:opts.destination,records:{}};
      save(opts.journal,journal);
    }
    validateJournal(journal,plan);
    const context={destination,quota,batchSize:number(opts,'batch',10,1,25),save:()=>save(opts.journal,journal,true)};
    if(command==='migrate'){
      function progress(){
        let checkpoint;
        try{checkpoint=read(opts.journal);}catch{
          console.error('Migration progress unavailable. Could not read the journal.');
          return;
        }
        const counts={};
        for(const {status} of Object.values(checkpoint.records))counts[status]=(counts[status]||0)+1;
        const examined=Object.keys(checkpoint.records).length;
        console.error(JSON.stringify({migrationProgress:true,total:plan.create.length,created:counts.created||0,
          remaining:plan.create.length-examined+(counts.pending||0),pending:counts.pending||0,
          collisions:counts.collision||0,unattributed:counts.unattributed||0,
          readBudgetLeft:quota.reads,writeBudgetLeft:quota.writes}));
      }
      progress();
      const timer=setInterval(progress,30000);
      try{await migrate(plan,journal,{...context,source:db(opts.source,'source')});}
      finally{clearInterval(timer);progress();}
    }else await rollback(plan,journal,context);
    const summary={};
    for(const {status} of Object.values(journal.records))summary[status]=(summary[status]||0)+1;
    console.log(JSON.stringify(summary));
    if(command==='migrate'&&(summary.unattributed||summary.collision)||
      command==='rollback'&&(summary.pending||summary.unattributed||summary.changed||summary.missing))process.exitCode=2;
  }finally{unlinkSync(lock);}
}

main(process.argv[2],process.argv.slice(3)).catch(error=>{console.error(error.message);process.exitCode=1;});
