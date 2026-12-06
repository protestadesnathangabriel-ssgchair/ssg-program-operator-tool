import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {closeSync,existsSync,fsyncSync,mkdirSync,openSync,readFileSync,realpathSync,renameSync,rmdirSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export const project='ssg-program-operator-tool';
export const demo='demo-ssg-production-recovery';
export const prefix=projectId=>'projects/'+projectId+'/databases/(default)/documents';
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
// JSON.stringify otherwise changes signed zero in a Firestore doubleValue.
export const encode=value=>JSON.stringify(value,(_key,child)=>Object.is(child,-0)?JSON.rawJSON('-0'):child);
export const load=path=>JSON.parse(readFileSync(path,'utf8'));
const check=(condition,message)=>{if(!condition)throw Error(message);};
const segment=value=>typeof value==='string'&&value.length>0&&value!=='.'&&value!=='..'&&!value.includes('/');
export function keyOf(name,projectId){
  check(typeof name==='string'&&name.startsWith(prefix(projectId)+'/'),'Unexpected document target');
  const key=name.slice(prefix(projectId).length+1);
  const parts=key.split('/');
  check(parts.length%2===0&&parts.every(segment),'Invalid document path');
  return key;
}
const pathFor=key=>key.split('/').map(encodeURIComponent).join('/');
export function atomic(path,value){
  const temp=path+'.'+randomUUID()+'.tmp';
  const fd=openSync(temp,'wx',0o600);
  try{writeFileSync(fd,encode(value)+'\n');fsyncSync(fd);}finally{closeSync(fd);}
  renameSync(temp,path);
  const dir=openSync(dirname(path),'r');
  try{fsyncSync(dir);}finally{closeSync(dir);}
}

function token(projectId,force){
  const data=JSON.parse(execFileSync('gcloud',['config','config-helper','--project='+projectId,'--format=json',
    ...(force?['--force-auth-refresh']:[])],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000})).credential;
  check(typeof data?.access_token==='string'&&data.access_token.length,'Cloud Shell authorization unavailable');
  return {value:data.access_token,expires:Date.parse(data.token_expiry)};
}
export function transport(projectId,{reads,calls,local=false,fetcher=fetch,credentials=token,wait=sleep}){
  check(projectId===(local?demo:project),'Unexpected project');
  let credential;
  const base=(local?'http://127.0.0.1:8187':'https://firestore.googleapis.com')+'/v1/'+prefix(projectId);
  return async (path,body,cost=0,write=false)=>{
    check(path!==':commit'||write,'Backup transport cannot commit');
    let refreshed=false;
    for(let attempt=0;attempt<4;attempt++){
      check(calls>0&&reads>=cost,'Budget exhausted. Check dashboard and resume the same directory.');
      if(!local&&(!credential||Date.now()>=credential.refreshAt)){
        const auth=credentials(projectId,refreshed);
        credential={...auth,refreshAt:Math.min(auth.expires||Infinity,Date.now()+240000)-30000};
      }
      calls--;reads-=cost;
      await wait(local?0:50);
      let response;
      try{
        response=await fetcher(base+path,{method:body?'POST':'GET',redirect:'error',
          signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+(local?'owner':credential.value),
            ...(body?{'Content-Type':'application/json'}:{})},...(body?{body:encode(body)}:{})});
        if(response.ok)return await response.json();
      }catch{
        if(write||attempt===3)throw Error(write?'Commit outcome uncertain. Run a new dry run.':'Read connection interrupted. Resume the same directory.');
        await wait(500*2**attempt);continue;
      }
      await response.body?.cancel().catch(()=>{});
      if(response.status===404&&!body)return null;
      if(response.status===401&&!local&&!refreshed){refreshed=true;credential=null;continue;}
      if(!write&&[408,429,500,502,503,504].includes(response.status)&&attempt<3){
        const header=response.headers.get('Retry-After');
        const delay=header?(/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now()):0;
        check(!(delay>30000),'Provider requested a longer pause. Resume after Retry-After.');
        await wait(Math.max(delay||0,500*2**attempt));continue;
      }
      throw Error('Firestore HTTP '+response.status+(write&&response.status>=500?'. Commit outcome uncertain. Run a new dry run.':''));
    }
    throw Error('Retry budget exhausted.');
  };
}
export function privateDirectory(path){
  const full=resolve(path), parent=realpathSync(dirname(full));
  let inGit=false;
  try{execFileSync('git',['-C',parent,'rev-parse','--show-toplevel'],{stdio:'ignore'});inGit=true;}catch{}
  check(!inGit,'Use a private directory outside Git');
  if(!existsSync(full))mkdirSync(full,{mode:0o700});
  check(realpathSync(full)===join(parent,full.split('/').at(-1))&&
    !((statSync(full).mode)&0o077),'Backup directory must be private and cannot be a symlink');
  return full;
}
export async function backup({dir,projectId,request,pageSize=50,progress=()=>{}}){
  const path=join(dir,'checkpoint.json'), manifest=join(dir,'manifest.json');
  check(!existsSync(manifest),'Backup already sealed');
  mkdirSync(join(dir,'.lock'),{mode:0o700});
  try{
    check(!existsSync(manifest),'Backup already sealed');
    const state=existsSync(path)?load(path):{version:1,project:projectId,startedAt:new Date().toISOString(),
      pageSize,jobs:[{kind:'ids',parent:''}],pages:[],documents:0,missingParents:0};
    check(state.version===1&&state.project===projectId&&state.pageSize===pageSize,'Checkpoint target or page size mismatch');
    atomic(path,state);
    while(state.jobs.length){
      const job=state.jobs.at(-1);
      const parent=job.parent?'/'+pathFor(job.parent):'';
      const cursor=job.cursor?{pageToken:job.cursor}:{};
      let next, children;
      if(job.kind==='ids'){
        const result=await request(parent+':listCollectionIds',{pageSize,...cursor},1);
        next=result.nextPageToken;
        children=(result.collectionIds||[]).map(id=>{
          check(segment(id),'Invalid collection ID');
          return {kind:'docs',parent:job.parent,collection:id};
        });
      }else{
        const query=new URLSearchParams({pageSize:String(pageSize),showMissing:'true',...cursor});
        const result=await request(parent+'/'+encodeURIComponent(job.collection)+'?'+query,undefined,pageSize);
        next=result.nextPageToken;
        const docs=result.documents||[];
        children=docs.map(doc=>{
          const key=keyOf(doc.name,projectId);
          const collection=(job.parent?job.parent+'/':'')+job.collection+'/';
          check(key.startsWith(collection)&&!key.slice(collection.length).includes('/'),'Unexpected collection page');
          return {kind:'ids',parent:key};
        });
        const records=docs.filter(doc=>doc.updateTime||doc.createTime);
        state.missingParents+=docs.length-records.length;
        if(records.length){
          const file='page-'+String(state.pages.length+1).padStart(8,'0')+'.json';
          atomic(join(dir,file),records);
          state.pages.push({file,count:records.length,sha256:sha(readFileSync(join(dir,file)))});
          state.documents+=records.length;
        }
      }
      if(next){check(next!==job.cursor,'Pagination stalled');job.cursor=next;}
      else state.jobs.pop();
      state.jobs.push(...children.reverse());
      atomic(path,state);
      progress(state.documents,state.jobs.length);
    }
    const {jobs,...finished}=state;
    atomic(manifest,{...finished,endedAt:new Date().toISOString(),consistentSnapshot:false});
    const result=verify(dir,projectId);
    atomic(join(dir,'manifest.sha256.json'),{sha256:result.digest});
    return result;
  }finally{rmdirSync(join(dir,'.lock'));}
}

export function verify(dir,projectId,expected){
  const bytes=readFileSync(join(dir,'manifest.json'));
  const digest=sha(bytes), manifest=JSON.parse(bytes);
  check(!expected||expected===digest,'Manifest SHA-256 mismatch');
  check(manifest.version===1&&manifest.project===projectId&&manifest.endedAt&&Array.isArray(manifest.pages),'Invalid backup manifest');
  const names=new Set();
  for(const [index,page] of manifest.pages.entries()){
    check(page.file==='page-'+String(index+1).padStart(8,'0')+'.json','Invalid page filename');
    const bytes=readFileSync(join(dir,page.file));
    check(sha(bytes)===page.sha256,'Page checksum mismatch');
    const rows=JSON.parse(bytes);
    check(Array.isArray(rows)&&rows.length===page.count,'Page count mismatch');
    for(const doc of rows){
      const key=keyOf(doc.name,projectId);
      check(!names.has(key)&&(doc.createTime||doc.updateTime),'Duplicate or missing document metadata');
      names.add(key);
    }
  }
  check(names.size===manifest.documents,'Manifest document count mismatch');
  return {digest,manifest};
}
export async function restore({dir,source,target,expected,request,apply=false,maxWrites=0}){
  check(expected&&/^[a-f0-9]{64}$/.test(expected),'An independently saved manifest SHA-256 is required');
  check((source===demo&&target===demo)||(source===project&&target===project),'Restore requires the original project to preserve references');
  const {manifest}=verify(dir,source,expected);
  const result={existing:0,missing:0,created:0,remaining:0};
  for(const page of manifest.pages){
    const bytes=readFileSync(join(dir,page.file));
    check(sha(bytes)===page.sha256,'Page checksum changed during restore');
    for(const doc of JSON.parse(bytes)){
      const key=keyOf(doc.name,source);
      if(await request('/'+pathFor(key),undefined,1)){result.existing++;continue;}
      result.missing++;
      if(!apply||result.created>=maxWrites){result.remaining++;continue;}
      await request(':commit',{writes:[{update:{name:prefix(target)+'/'+key,fields:doc.fields||{}},
        currentDocument:{exists:false}}]},0,true);
      result.created++;
    }
  }
  return result;
}
