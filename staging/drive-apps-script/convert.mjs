import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,statSync,lstatSync,realpathSync,linkSync,unlinkSync} from 'node:fs';
import {dirname,resolve,relative,isAbsolute} from 'node:path';
import {rootId,mediaRecord,documents,reconcile} from '../drive-media/indexer.mjs';
import {digest} from '../library-migration/firestore.mjs';

const fail=message=>{throw Error(message);};
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);
const uint=value=>Number.isSafeInteger(value)&&value>=0;
const validTime=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const keys=(value,expected)=>Boolean(value&&Object.keys(value).sort().join(',')===expected.split(',').sort().join(','));
function privatePath(path){
  const directory=realpathSync(dirname(resolve(path)));
  const from=relative(process.cwd(),directory);
  if((!isAbsolute(from)&&from!=='..'&&!from.startsWith('../'))||(statSync(directory).mode&0o077))
    fail('Use a private directory outside the repository');
  return resolve(directory,resolve(path).split('/').at(-1));
}
function bytes(path,max){
  const stat=lstatSync(path);
  if(!stat.isFile()||stat.size>max)fail('Invalid export file or size');
  return readFileSync(path);
}
function checked(directory,entry,max){
  const data=bytes(resolve(directory,entry.name),max);
  if(hash(data)!==entry.sha256)fail('Export checksum mismatch');
  return JSON.parse(data.toString('utf8'));
}

export function loadExport(manifestPath){
  const directory=dirname(manifestPath);
  const manifest=JSON.parse(bytes(manifestPath,2*1024**2).toString('utf8'));
  if(!keys(manifest,'version,root,complete,checkpoint,records,shards,unavailableFolders,unverifiableEntries')||
    manifest.version!==1||manifest.root!==rootId||manifest.complete!==true||
    !keys(manifest.checkpoint,'name,sha256')||manifest.checkpoint.name!=='checkpoint.json'||
    !uint(manifest.records)||manifest.records>50000||!Array.isArray(manifest.shards)||manifest.shards.length>20000)
    fail('Expected a completed v1 export of the allowlisted root');
  const state=checked(directory,manifest.checkpoint,32*1024**2);
  if(!keys(state,'version,root,indexedAt,status,requests,cursor,queue,seen,unavailable,shortcuts,skipped,unverifiable,recordCount,shards')||
    state.version!==1||state.root!==rootId||state.status!=='completed'||!validTime(state.indexedAt)||
    !uint(state.requests)||state.requests>20000||!Array.isArray(state.queue)||state.queue[0]?.id!==rootId||
    state.cursor!==state.queue.length||!Array.isArray(state.seen)||state.seen.length>50001||
    !Array.isArray(state.unavailable)||state.unavailable.length!==manifest.unavailableFolders||
    state.unverifiable!==manifest.unverifiableEntries||![state.shortcuts,state.skipped,state.unverifiable].every(uint)||
    state.recordCount!==manifest.records||digest(state.shards)!==digest(manifest.shards))
    fail('Checkpoint is incomplete or disagrees with the manifest');
  const seen=new Set(state.seen);
  const folders=new Map(state.queue.map(row=>{
    if(!keys(row,'id,path')||!id(row.id)||typeof row.path!=='string'||!row.path||!seen.has(row.id))fail('Invalid completed folder queue');
    return [row.id,row.path];
  }));
  if(seen.size!==state.seen.length||!state.seen.every(id)||folders.size!==state.queue.length||
    new Set(state.unavailable).size!==state.unavailable.length||
    state.unavailable.some(value=>value===rootId||!folders.has(value)))fail('Invalid scanned IDs');
  const records=[], files=new Set();
  for(const [index,entry] of manifest.shards.entries()){
    const prefix='media-'+String(index+1).padStart(6,'0')+'-';
    if(!keys(entry,'name,sha256,count')||typeof entry.name!=='string'||!entry.name.startsWith(prefix)||
      !/^media-\d{6}-[a-f0-9-]{36}\.json$/.test(entry.name)||!uint(entry.count)||entry.count<1||entry.count>80)
      fail('Invalid shard descriptor');
    const data=checked(directory,entry,8*1024**2);
    if(!keys(data,'version,root,records')||data.version!==1||data.root!==rootId||
      !Array.isArray(data.records)||data.records.length!==entry.count)fail('Invalid shard content');
    for(const row of data.records){
      if(!row||!id(row.driveFileId)||!seen.has(row.driveFileId)||files.has(row.driveFileId)||folders.has(row.driveFileId)||
        !folders.has(row.parentFolderId)||folders.get(row.parentFolderId)!==row.folder||state.unavailable.includes(row.parentFolderId)||
        (row.modifiedTime!==undefined&&!validTime(row.modifiedTime)))fail('Invalid or duplicate indexed record');
      const canonical=mediaRecord({id:row.driveFileId,name:row.name,mimeType:row.mimeType,webViewLink:row.url,
        modifiedTime:row.modifiedTime,size:row.sizeBytes,videoMediaMetadata:{durationMillis:row.durationMillis}},
      {id:row.parentFolderId,path:row.folder},state.indexedAt);
      if(!canonical||digest(canonical)!==digest(row))fail('Invalid record schema or derived metadata');
      records.push(canonical);
      files.add(row.driveFileId);
    }
  }
  if(records.length!==manifest.records||seen.size!==folders.size+records.length+state.shortcuts+state.skipped)
    fail('Export totals do not match verified records');
  const {status,shards,recordCount,...checkpoint}=state;
  const converted={...checkpoint,records};
  documents(converted);
  return converted;
}

function write(path,value){
  const temporary=path+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temporary,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
    linkSync(temporary,path);
  }finally{try{unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}}
}
function main(args){
  if(args[0]==='convert'&&args.length===3){
    const state=loadExport(privatePath(args[1]));
    write(privatePath(args[2]),state);
    console.log(JSON.stringify({complete:true,records:state.records.length,unavailableFolders:state.unavailable.length,
      unverifiableEntries:state.unverifiable}));
  }else if(args[0]==='changes'&&args.length===4){
    const result=reconcile(loadExport(privatePath(args[1])),loadExport(privatePath(args[2])));
    write(privatePath(args[3]),result);
    console.log(JSON.stringify({added:result.added.length,updated:result.updated.length,unobserved:result.unobserved.length}));
  }else fail('Use convert MANIFEST INDEX or changes PREVIOUS_MANIFEST CURRENT_MANIFEST REPORT');
}
if(process.argv[1]&&resolve(process.argv[1])===new URL(import.meta.url).pathname){
  try{main(process.argv.slice(2));}catch(error){console.error(error.message);process.exitCode=1;}
}
