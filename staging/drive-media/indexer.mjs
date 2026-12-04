import {setTimeout as pause} from 'node:timers/promises';
import {digest} from '../library-migration/firestore.mjs';

export const rootId='1-dy-CEXV13n2ELELv6EccoA9OzfmQykG';
export const driveSource='google-drive:'+rootId;
const folder='application/vnd.google-apps.folder';
const shortcut='application/vnd.google-apps.shortcut';
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id);
const text=value=>typeof value==='string'?value:'';
const normalized=value=>value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}\s'-]/gu,' ').replace(/\s+/g,' ').trim();

function category(mime){
  if(/^(video|audio|image)\//.test(mime))return mime.split('/')[0];
  if(/^application\/(?:pdf|msword|vnd\.openxmlformats-officedocument\.|vnd\.google-apps\.(?:document|spreadsheet|presentation)$)/.test(mime)||mime==='text/plain')return 'document';
  return null;
}

export function mediaRecord(file,parent,indexedAt) {
  const mimeType=text(file.mimeType),kind=category(mimeType),name=text(file.name);
  let url;
  try{url=new URL(file.webViewLink);}catch{return null;}
  if(!kind||!name||url.protocol!=='https:'||!['drive.google.com','docs.google.com'].includes(url.hostname)||
    url.username||url.password||url.port)return null;
  const searchText=normalized(name+' '+parent.path).slice(0,8000);
  const searchTerms=[...new Set(searchText.split(' ').flatMap(term=>[term,...term.split(/[-']/)]).filter(term=>term.length>1&&Buffer.byteLength(term)<=256))].slice(0,200);
  const millis=Number(file.videoMediaMetadata?.durationMillis);
  const modified=text(file.modifiedTime);
  return {driveFileId:file.id,name,title:name,mimeType,mediaType:mimeType,url:file.webViewLink,link:file.webViewLink,
    parentFolderId:parent.id,folder:parent.path,kind,source:driveSource,indexedAt,searchText,searchTerms,
    ...(modified?{modified,modifiedTime:modified}:{}),
    ...(typeof file.size==='string'&&/^\d+$/.test(file.size)?{sizeBytes:file.size}:{}),
    ...(kind==='video'&&Number.isSafeInteger(millis)&&millis>0?{durationMillis:millis,durationSeconds:millis/1000}:{})};
}

export function initialState(){
  return {version:1,root:rootId,indexedAt:new Date().toISOString(),requests:0,cursor:0,queue:[],seen:[],records:[],unavailable:[],shortcuts:0,skipped:0,unverifiable:0};
}

export async function scan(state,{get,save,maxRequests,maxRecords,wait=pause,pace=300,pageSize=500}) {
  if(state.version!==1||state.root!==rootId)throw Error('Checkpoint root or version mismatch');
  const seen=new Set(state.seen);
  async function request(path,query) {
    for(let retry=0;;retry++){
      if(state.requests>=maxRequests)throw Error('Drive request ceiling reached. Resume from the same checkpoint with a reviewed ceiling.');
      state.requests++;
      save();
      await wait(pace);
      let response;
      try{response=await get(path,query);}catch(error){if(retry===4)throw error;}
      if(response?.ok)return response.json();
      const body=response?await response.json().catch(()=>({})):{};
      const reason=body.error?.errors?.[0]?.reason;
      const rate=response?.status===429||['userRateLimitExceeded','rateLimitExceeded','backendError'].includes(reason);
      if(response&&(response.status===404||response.status===403&&!rate&&['forbidden','insufficientFilePermissions','teamDriveMembershipRequired','notFound'].includes(reason)))
        return {unavailable:true};
      if(response?.status===400&&query.pageToken&&/page.?token/i.test(body.error?.message||''))return {expiredPage:true};
      if(response&&!rate&&response.status<500)throw Error('Drive HTTP '+response.status+' during metadata scan');
      if(retry===4)throw Error('Drive retries exhausted. Resume from checkpoint.');
      const header=response?.headers.get('retry-after');
      const retryAfter=header&&(/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now());
      if(retryAfter>60000)throw Error('Drive requested a longer pause. Resume after the Retry-After interval.');
      await wait(Math.max(retryAfter||0,1000*2**retry));
    }
  }

  if(!state.queue.length){
    const root=await request('/'+rootId,{fields:'id,name,mimeType,trashed',supportsAllDrives:'true'});
    if(root.unavailable||root.id!==rootId||root.mimeType!==folder||root.trashed||!text(root.name))
      throw Error('The authorized account could not confirm access to the allowlisted root folder');
    state.queue.push({id:rootId,path:root.name});
    state.seen.push(rootId);
    seen.add(rootId);
    save();
  }
  while(state.cursor<state.queue.length){
    const parent=state.queue[state.cursor];
    if(!validId(parent.id))throw Error('Invalid folder ID in checkpoint');
    const page=await request('',{q:"'"+parent.id+"' in parents and trashed = false",
      supportsAllDrives:'true',includeItemsFromAllDrives:'true',pageSize:String(pageSize),
      fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,webViewLink,parents,modifiedTime,size,videoMediaMetadata(durationMillis))',
      ...(parent.token?{pageToken:parent.token}:{})});
    if(page.expiredPage){
      delete parent.token;
      save();
      continue;
    }
    if(page.unavailable){
      if(parent.id===rootId)throw Error('The authorized account could not list the allowlisted root folder');
      state.unavailable.push(parent.id);
    }else{
      if(page.incompleteSearch)throw Error('Drive returned an incomplete listing. Review account access before resuming.');
      if(!Array.isArray(page.files))throw Error('Drive returned an invalid file listing');
      const entries=new Map();
      let unverifiable=0;
      for(const file of page.files){
        if(!validId(file.id)||!Array.isArray(file.parents)||!file.parents.includes(parent.id))unverifiable++;
        else if(!seen.has(file.id))entries.set(file.id,file);
      }
      if(seen.size-1+entries.size>maxRecords)throw Error('Drive record ceiling reached. Resume with a reviewed ceiling.');
      state.unverifiable=(state.unverifiable||0)+unverifiable;
      for(const file of entries.values()){
        seen.add(file.id);
        state.seen.push(file.id);
        if(file.mimeType===folder)state.queue.push({id:file.id,path:parent.path+'/'+text(file.name)});
        else if(file.mimeType===shortcut)state.shortcuts++;
        else{
          const record=mediaRecord(file,parent,state.indexedAt);
          if(record)state.records.push(record);
          else state.skipped++;
        }
      }
    }
    if(page.nextPageToken&&page.nextPageToken===parent.token)throw Error('Drive pagination did not advance');
    if(page.nextPageToken)parent.token=page.nextPageToken;
    else{delete parent.token;state.cursor++;}
    save();
  }
  return summary(state);
}

export function summary(state){
  return {complete:Boolean(state.queue.length&&state.cursor===state.queue.length),requests:state.requests,
    folders:state.queue.length,processedFolders:state.cursor,records:state.records.length,unavailableFolders:state.unavailable.length,
    skippedShortcuts:state.shortcuts,skippedAssets:state.skipped,unverifiableEntries:state.unverifiable||0};
}

export function reconcile(previous,current){
  if(![previous,current].every(state=>state.root===rootId&&summary(state).complete))throw Error('Reconciliation requires completed scans of the allowlisted root');
  const old=new Map(previous.records.map(record=>[record.driveFileId,record]));
  const added=[],updated=[],unobserved=[];
  for(const record of current.records){
    const before=old.get(record.driveFileId);
    if(!before)added.push(record.driveFileId);
    else{
      const {indexedAt:oldTime,...oldFields}=before;
      const {indexedAt:newTime,...newFields}=record;
      if(digest(oldFields)!==digest(newFields))updated.push({id:record.driveFileId,
        moved:before.parentFolderId!==record.parentFolderId||before.folder!==record.folder,renamed:before.name!==record.name});
      old.delete(record.driveFileId);
    }
  }
  unobserved.push(...old.keys());
  return {added,updated,unobserved,unavailableFolders:current.unavailable.length};
}

export function documents(state){
  if(state.root!==rootId||!summary(state).complete)throw Error('A completed allowlisted index is required');
  const result=new Map();
  for(const record of state.records){
    if(!validId(record.driveFileId)||record.source!==driveSource)throw Error('Invalid indexed record');
    const key='mediaLibrary/'+record.driveFileId;
    if(result.has(key))throw Error('Duplicate indexed file');
    const fields=Object.fromEntries(Object.entries(record).map(([key,value])=>[key,
      Array.isArray(value)?{arrayValue:{values:value.map(stringValue=>({stringValue}))}}:
      typeof value==='number'?{doubleValue:value}:{stringValue:value}]));
    result.set(key,{fields});
  }
  return result;
}
