import {digest,fingerprint} from '../library-migration/firestore.mjs';
import {compare} from '../library-migration/workflow.mjs';
import {documents,driveSource} from './indexer.mjs';

function recordedDriveId(fields){
  const explicit=fields.driveFileId?.stringValue;
  if(explicit)return explicit;
  for(const value of [fields.url?.stringValue,fields.link?.stringValue]){
    let url;
    try{url=new URL(value);}catch{continue;}
    if(url.protocol!=='https:'||!['drive.google.com','docs.google.com'].includes(url.hostname))continue;
    const id=/\/d\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(url.pathname)?.[1]||url.searchParams.get('id');
    if(id)return id;
  }
}
export const estimatedBytes=doc=>Buffer.byteLength(JSON.stringify(doc))+4096+2048*doc.fields.searchTerms.arrayValue.values.length;

export async function buildMediaPlan(index,project,destination){
  const docs=documents(index);
  const records=Array.from(docs,([key,doc])=>({key,hash:fingerprint(doc)}));
  const existing=[], aliases=new Map();
  for await(const {key,hash,fields} of destination){
    existing.push({key,hash});
    const id=recordedDriveId(fields);
    if(id&&!aliases.has(id))aliases.set(id,{key,hash});
  }
  const plan=compare({version:1,role:'source',project:driveSource,records},
    {version:1,role:'destination',project,records:existing},driveSource,project);
  plan.aliasCollisions=[];
  plan.create=plan.create.filter(record=>{
    const alias=aliases.get(record.key.slice('mediaLibrary/'.length));
    if(!alias)return true;
    plan.aliasCollisions.push({sourceKey:record.key,destinationKey:alias.key,destinationHash:alias.hash});
    return false;
  });
  plan.indexDigest=digest(index);
  plan.estimatedStorageBytes=plan.create.reduce((total,{key})=>total+estimatedBytes(docs.get(key)),0);
  return plan;
}
