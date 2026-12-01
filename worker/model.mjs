import '../live-model.js';
import {fault} from './auth.mjs';

const {schema,validId,fieldKey,pathOf}=SSGLiveModel;
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const only=(value,keys)=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key)));
const reject=(message)=>{throw fault(400,message);};
const identifier=(kind,id)=>kind+':'+id;

function validateValue(value,rule){
  if(typeof rule==='number')return typeof value==='string'&&value.length<=rule;
  if(rule==='boolean')return typeof value==='boolean';
  if(rule==='color')return typeof value==='string'&&/^(?:#[a-f0-9]{6})?$/i.test(value);
  if(rule==='type')return ['PROGRAM_FLOW','PROGRAM_SEQUENCE'].includes(value);
  if(rule==='hosts')return Array.isArray(value)&&value.length<=16&&value.every(host=>only(host,['name','color'])&&
    typeof host.name==='string'&&host.name.length<=120&&typeof host.color==='string'&&/^#[a-f0-9]{6}$/i.test(host.color));
  return false;
}

function memberIds(layout,type){
  if(!only(layout,['sections','items','order'])||!Array.isArray(layout.sections)||!Array.isArray(layout.items)) reject('Malformed layout');
  const members=new Set(), top=new Set();
  const push=(kind,id,root)=>{
    if(!validId(id)||members.has(identifier(kind,id)))reject('Duplicate or invalid layout record');
    const name=identifier(kind,id);
    members.add(name);
    if(root)top.add(name);
  };
  for(const section of layout.sections){
    if(!only(section,['id','items'])||!Array.isArray(section.items))reject('Invalid section layout');
    push('section',section.id,true);
    for(const id of section.items)push('item',id,false);
  }
  for(const id of layout.items)push('item',id,true);
  if(members.size>400)reject('Program exceeds the 400-record live limit');
  if(type==='PROGRAM_SEQUENCE'&&(layout.sections.length!==1||layout.items.length))reject('Sequence layout requires a single TAKE list');
  if(layout.order!==null&&(!Array.isArray(layout.order)||layout.order.length!==top.size||
    new Set(layout.order).size!==top.size||layout.order.some(id=>!top.has(id))))reject('Invalid top-level order');
  return members;
}
function decodeField(key){
  let path;
  if(typeof key!=='string'||!/^(?:[a-f0-9]{2}){1,512}$/.test(key))reject('Invalid field path');
  try{path=pathOf(key);}catch{reject('Invalid field path');}
  if(!Array.isArray(path)||fieldKey(path)!==key)reject('Non-canonical field path');
  const [kind,id,name]=path;
  if(kind==='program'&&path.length===2&&Object.hasOwn(schema.program,id))return {kind,field:id};
  if(['section','item'].includes(kind)&&path.length===3&&validId(id)&&Object.hasOwn(schema[kind],name))return {kind,id,field:name};
  return reject('Unknown live field');
}
function validateField(path,value){
  if(!validateValue(value,schema[path.kind][path.field]))reject('Wrong field type or size');
}
const typeKey=fieldKey(['program','type']);
const titleKey=fieldKey(['program','title']);

export function seed(guide,id){
  const document={...guide,id,type:guide.type||'PROGRAM_FLOW'};
  let state;
  try{state=SSGLiveModel.seed(document);}catch{throw fault(400,'Permanent program has invalid records');}
  const members=memberIds(state.fields.layout.value,document.type);
  for(const [key,entry] of Object.entries(state.fields)){
    if(key==='layout')continue;
    const path=decodeField(key);
    validateField(path,entry.value);
    if(path.id&&!members.has(identifier(path.kind,path.id)))reject('Unreferenced permanent record');
  }
  if(!state.fields[titleKey]?.value?.trim())reject('Program title required');
  return {...state,schema:3,retired:{},receiptIds:{},deleted:false};
}

export function apply(state,batch,uid){
  if(!only(batch,['id','client','sequence','generation','queuedAt','changes'])||!uuid(batch.id)||!uuid(batch.generation)||
    typeof batch.client!=='string'||!batch.client.startsWith(uid+':')||!uuid(batch.client.slice(uid.length+1))||
    !Number.isSafeInteger(batch.sequence)||batch.sequence<1||batch.sequence>2147483647||
    !batch.changes||typeof batch.changes!=='object'||Array.isArray(batch.changes))reject('Invalid operation receipt');
  if(state.deleted)throw fault(404,'Program deleted');
  if(state.generation!==batch.generation)return {conflict:'generation'};
  const previous=state.receipts[batch.client]||0;
  if(previous===batch.sequence&&state.receiptIds[batch.client]!==batch.id)return {conflict:'receipt'};
  if(previous>=batch.sequence)return {duplicate:true};
  if(!previous&&Object.keys(state.receipts).length>=1000)throw fault(429,'Too many editor clients in this program');
  const changes=Object.entries(batch.changes);
  if(!changes.length||changes.length>6801)reject('Empty or oversized operation');
  const type=state.fields[typeKey].value;
  const before=memberIds(state.fields.layout.value,type);
  const layout=batch.changes.layout;
  if(layout?.deleted)reject('Layout cannot be deleted');
  const after=layout?memberIds(layout.value,type):before;
  const added=new Set([...after].filter(record=>!before.has(record)));
  for(const record of added)if(Object.hasOwn(state.retired,record))return {conflict:'deleted-record'};
  const introduced=new Set(), nextFields={...state.fields}, delta={};
  for(const [key,change] of changes){
    if(!only(change,['expected','value','deleted'])||
      (change.expected!==''&&!uuid(change.expected))||
      (change.deleted===true?Object.hasOwn(change,'value'):!Object.hasOwn(change,'value')||Object.hasOwn(change,'deleted')))reject('Invalid field version or mutation');
    if((state.fields[key]?.version??'')!==change.expected)return {conflict:key};
    if(key!=='layout'){
      const path=decodeField(key);
      if(key===typeKey||key===titleKey&&change.deleted===true)reject('Protected program field');
      const record=path.id&&identifier(path.kind,path.id);
      if(record&&(!before.has(record)&&!after.has(record)||!after.has(record)&&!change.deleted))reject('Write to an unrelated record');
      if(!change.deleted){
        validateField(path,change.value);
        if(record)introduced.add(record);
      }
    }
    delta[key]=change.deleted?{deleted:true,version:batch.id}:{value:change.value,version:batch.id};
    nextFields[key]=delta[key];
  }
  for(const record of added)if(!introduced.has(record))reject('Layout references a missing record');
  const retired={...state.retired};
  if(layout){
    for(const record of before)if(!after.has(record))retired[record]=true;
    if(Object.keys(retired).length>10000)throw fault(429,'Program retired-record limit reached');
    for(const [key,entry] of Object.entries(nextFields)){
      if(key==='layout'||entry.deleted)continue;
      const path=decodeField(key);
      if(path.id&&!after.has(identifier(path.kind,path.id)))reject('Removed record still has live fields');
    }
  }
  const revision=state.revision+1;
  return {state:{...state,revision,fields:nextFields,retired,lastOperation:batch.id,
    receipts:{...state.receipts,[batch.client]:batch.sequence},
    receiptIds:{...state.receiptIds,[batch.client]:batch.id}},
    message:{type:'delta',generation:state.generation,revision,fields:delta,client:batch.client,sequence:batch.sequence}};
}
export function snapshot(state){
  if(!state||state.deleted)return null;
  const {retired,receiptIds,deleted,...publicState}=state;
  return publicState;
}
