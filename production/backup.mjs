import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {closeSync,existsSync,fsyncSync,mkdirSync,openSync,readFileSync,realpathSync,renameSync,rmdirSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export const project='ssg-program-operator-tool';
export const readCeiling=1000;
export const coverage='targeted-top-level-production-v1';
export const collections=Object.freeze(['guides','guideLiveDrafts','users','officerAccessRequests','lineups','operatorSessions']);
const scopedKey=key=>key.split('/').length===2&&collections.includes(key.split('/')[0]);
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
  return async (path,body,cost=0,write=false,reserve=()=>{})=>{
    check(path!==':commit'||write,'Backup transport cannot commit');
    let refreshed=false;
    for(let attempt=0;attempt<4;attempt++){
      check(calls>0&&reads>=cost,'Budget exhausted. Check dashboard and resume the same directory.');
      if(!local&&(!credential||Date.now()>=credential.refreshAt)){
        const auth=credentials(projectId,refreshed);
        credential={...auth,refreshAt:Math.min(auth.expires||Infinity,Date.now()+240000)-30000};
      }
      reserve(cost);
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
export async function backup({dir,projectId,request,readLimit=readCeiling,progress=()=>{}}){
  const path=join(dir,'checkpoint.json'), manifest=join(dir,'manifest.json');
  check(Number.isSafeInteger(readLimit)&&readLimit>0&&readLimit<=readCeiling,'Invalid targeted read budget');
  mkdirSync(join(dir,'.lock'),{mode:0o700});
  try{
    check(!existsSync(manifest),'Backup already sealed');
    const state=existsSync(path)?load(path):{version:2,coverage,project:projectId,
      startedAt:new Date().toISOString(),collectionIndex:0,collections:[...collections],
      pages:[],documents:0,reservedReads:0};
    validateCoverage(state,projectId);
    check(Number.isInteger(state.collectionIndex)&&state.collectionIndex>=0&&state.collectionIndex<=collections.length,
      'Invalid targeted checkpoint cursor');
    function reserve(cost){
      check(state.reservedReads+cost<=readLimit,'Targeted read budget exhausted');
      state.reservedReads+=cost;
      atomic(path,state);
      progress(state.documents,state.reservedReads);
    }
    while(state.collectionIndex<collections.length){
      const collection=collections[state.collectionIndex];
      const limit=Math.min(20,readLimit-state.reservedReads);
      check(limit>0,'Targeted read budget exhausted');
      // ListDocuments can continue from a page token with a smaller page size.
      const query=new URLSearchParams({pageSize:String(limit),...(state.cursor?{pageToken:state.cursor}:{})});
      const result=await request('/'+collection+'?'+query,undefined,limit,false,reserve);
      check(result&&typeof result==='object'&&!Array.isArray(result),'Targeted collection listing unavailable');
      const records=result.documents||[];
      check(Array.isArray(records)&&records.length<=limit,'Invalid targeted page size');
      for(const doc of records){
        const key=keyOf(doc.name,projectId);
        check(scopedKey(key)&&key.startsWith(collection+'/')&&(doc.updateTime||doc.createTime),'Unexpected targeted document');
      }
      const next=result?.nextPageToken;
      check(!next||typeof next==='string'&&next!==state.cursor,'Pagination stalled');
      if(records.length){
        const file='page-'+String(state.pages.length+1).padStart(8,'0')+'.json';
        atomic(join(dir,file),records);
        state.pages.push({file,count:records.length,sha256:sha(readFileSync(join(dir,file)))});
        state.documents+=records.length;
      }
      if(next)state.cursor=next;
      else{delete state.cursor;state.collectionIndex++;}
      atomic(path,state);
    }
    const {collectionIndex,...finished}=state;
    atomic(manifest,{...finished,endedAt:new Date().toISOString(),consistentSnapshot:false,completeDatabase:false});
    const result=verify(dir,projectId);
    atomic(join(dir,'manifest.sha256.json'),{sha256:result.digest});
    return result;
  }finally{rmdirSync(join(dir,'.lock'));}
}

function validateCoverage(value,projectId){
  check(value.version===2&&value.coverage===coverage&&value.project===projectId&&
    encode(value.collections)===encode(collections)&&Number.isInteger(value.reservedReads)&&
    value.reservedReads>=0&&value.reservedReads<=readCeiling,'Invalid targeted backup coverage or budget');
}

export function verify(dir,projectId,expected){
  const bytes=readFileSync(join(dir,'manifest.json'));
  const digest=sha(bytes), manifest=JSON.parse(bytes);
  check(!expected||expected===digest,'Manifest SHA-256 mismatch');
  validateCoverage(manifest,projectId);
  check(manifest.completeDatabase===false&&manifest.endedAt&&Array.isArray(manifest.pages),'Invalid targeted backup manifest');
  const names=new Set();
  for(const [index,page] of manifest.pages.entries()){
    check(page.file==='page-'+String(index+1).padStart(8,'0')+'.json','Invalid page filename');
    const bytes=readFileSync(join(dir,page.file));
    check(sha(bytes)===page.sha256,'Page checksum mismatch');
    const rows=JSON.parse(bytes);
    check(Array.isArray(rows)&&rows.length===page.count,'Page count mismatch');
    for(const doc of rows){
      const key=keyOf(doc.name,projectId);
      check(scopedKey(key)&&!names.has(key)&&(doc.createTime||doc.updateTime),'Duplicate or missing document metadata');
      names.add(key);
    }
  }
  check(names.size===manifest.documents&&names.size<=manifest.reservedReads,'Manifest document count mismatch');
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
