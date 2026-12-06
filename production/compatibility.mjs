import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {decodeFields} from '../worker/firestore.mjs';
import {seed} from '../worker/model.mjs';
import {keyOf,load,sha,verify} from './backup.mjs';

function changesFirestoreType(value){
  if(value.arrayValue)return (value.arrayValue.values||[]).some(changesFirestoreType);
  if(value.mapValue)return Object.values(value.mapValue.fields||{}).some(changesFirestoreType);
  if('timestampValue' in value)return true;
  if('integerValue' in value)return !Number.isSafeInteger(Number(value.integerValue));
  if('doubleValue' in value)return !Number.isFinite(value.doubleValue)||Number.isSafeInteger(value.doubleValue);
  return false;
}

const libraries=new Set(['mediaLibrary','songLibrary','lyricsLibrary']);

export function classify(doc,project){
  const path=keyOf(doc.name,project), [collection,id]=path.split('/');
  const typed=doc.fields||{};
  const flag=(category,blocking=false)=>({category,blocking});
  if(path.split('/').length!==2)return [flag('nested-document')];
  if(collection==='guides'){
    if(Object.hasOwn(typed,'_liveCheckpoint'))return [flag('foreign-checkpoint',true)];
    // Firestore commit rewrites the entire permanent document, including legacy fields.
    let guide;
    try{guide=decodeFields(typed);}catch{return [flag('unsupported-guide-field-type',true)];}
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))return [flag('guide-id-rejected',true)];
    if(Object.values(typed).some(changesFirestoreType))return [flag('checkpoint-would-convert-field-type',true)];
    if(Object.hasOwn(guide,'id')&&guide.id!==id)return [flag('guide-id-field-mismatch',true)];
    try{
      const live=seed(guide,id);
      if(Buffer.byteLength(JSON.stringify(live))>768*1024)return [flag('guide-state-oversized',true)];
    }catch{return [flag('guide-seed-rejected',true)];}
    return [flag('guide-seed-compatible'),...(!guide.type?[flag('legacy-flow-missing-type')]:[])];
  }
  if(collection==='users'){
    const role=typed.role?.stringValue;
    if(['officer','admin'].includes(role))return [flag(role==='admin'?'admin-role':'officer-role')];
    return [flag('noncanonical-role',Boolean(role&&['officer','admin'].includes(role.toLowerCase())))];
  }
  if(libraries.has(collection)){
    const searchable=typed.searchTerms?.arrayValue?.values?.some(value=>typeof value.stringValue==='string'&&value.stringValue.length>1);
    return [flag(searchable?'search-terms-present':'library-search-terms-missing',!searchable)];
  }
  if(collection==='guideLiveDrafts'||collection==='livePrograms')return [flag('legacy-live-record')];
  if(collection==='operatorSessions')return [flag('operator-presence')];
  if(collection==='lineups'||collection==='officerAccessRequests')return [flag(collection)];
  return [flag('other-top-level-document')];
}

export function review(dir,project,expected){
  const {manifest,digest}=verify(dir,project,expected);
  const counts={}, findings=[];
  for(const page of manifest.pages){
    const path=join(dir,page.file);
    if(sha(readFileSync(path))!==page.sha256)throw Error('Backup changed during compatibility review');
    for(const doc of load(path)){
      for(const {category,blocking} of classify(doc,project)){
        counts[category]=(counts[category]||0)+1;
        if(blocking)findings.push({path:keyOf(doc.name,project),category});
      }
    }
  }
  if(!counts['admin-role'])findings.push({category:'no-admin-role-found'});
  return {manifest:digest,counts,findings,passed:findings.length===0};
}
