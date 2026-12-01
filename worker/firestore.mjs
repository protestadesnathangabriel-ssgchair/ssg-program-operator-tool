import {fault,local,serviceToken} from './auth.mjs';
const api=env=>(local(env)?'http://127.0.0.1:8187':'https://firestore.googleapis.com')+
  '/v1/projects/'+encodeURIComponent(env.FIREBASE_PROJECT)+'/databases/(default)/documents/';
const endpoint=(env,collection,id)=>api(env)+collection+'/'+encodeURIComponent(id);

function unpack(value){
  if('stringValue' in value)return value.stringValue;
  if('booleanValue' in value)return value.booleanValue;
  if('integerValue' in value)return Number(value.integerValue);
  if('doubleValue' in value)return value.doubleValue;
  if('timestampValue' in value)return value.timestampValue;
  if('nullValue' in value)return null;
  if(value.arrayValue)return (value.arrayValue.values||[]).map(unpack);
  if(value.mapValue)return fields(value.mapValue.fields);
  throw fault(409,'Unsupported permanent field type');
}
const fields=data=>Object.fromEntries(Object.entries(data||{}).map(([key,value])=>[key,unpack(value)]));
function pack(value){
  if(value===null)return {nullValue:null};
  if(typeof value==='boolean')return {booleanValue:value};
  if(typeof value==='string')return {stringValue:value};
  if(Number.isSafeInteger(value))return {integerValue:String(value)};
  if(typeof value==='number'&&Number.isFinite(value))return {doubleValue:value};
  if(Array.isArray(value))return {arrayValue:{values:value.map(pack)}};
  if(value&&typeof value==='object')return {mapValue:{fields:packFields(value)}};
  throw fault(409,'Unsupported checkpoint field type');
}
const packFields=data=>Object.fromEntries(Object.entries(data).map(([key,value])=>[key,pack(value)]));

export async function read(env,collection,id,token){
  const response=await fetch(endpoint(env,collection,id),{headers:{Authorization:'Bearer '+token}});
  if(response.status===404)return null;
  if(!response.ok)throw fault(response.status===403?403:503,'Firestore authorization or record unavailable');
  const data=await response.json();
  return {guide:fields(data.fields),updateTime:data.updateTime,name:data.name};
}
export async function checkpoint(env,state,actor){
  const token=await serviceToken(env),id=state.programId;
  const current=await read(env,'guides',id,token);
  if(!current)throw fault(404,'Program deleted');
  const marker=current.guide._liveCheckpoint;
  if(marker&&(marker.generation!==state.generation||marker.revision>state.revision))throw fault(409,'Checkpoint generation or revision changed');
  if(marker?.generation===state.generation&&marker.revision===state.revision)return {...current.guide,id};
  const guide=SSGLiveModel.guide(state,current.guide);
  delete guide.programStartedAt;
  const now=new Date().toISOString();
  guide.createdAt=current.guide.createdAt||now;
  guide.updatedAt=now;
  guide._liveCheckpoint={generation:state.generation,revision:state.revision,savedAt:now,actor};
  await write(env,token,{update:{name:current.name,fields:packFields(guide)},
    currentDocument:{updateTime:current.updateTime}});
  return guide;
}
export async function remove(env,id){
  const token=await serviceToken(env);
  const current=await read(env,'guides',id,token);
  if(!current)return;
  await write(env,token,{delete:current.name,currentDocument:{updateTime:current.updateTime}});
}
async function write(env,token,change){
  const response=await fetch(api(env).replace(/\/$/,'')+':commit',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({writes:[change]})
  });
  if(!response.ok)throw fault(response.status===400||response.status===409||response.status===412?409:503,
    'Permanent conditional write failed');
}
export { fields as decodeFields };
