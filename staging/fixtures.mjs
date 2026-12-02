import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {targets} from './prepare.mjs';
import {libraryFixtures} from './library-fixtures.mjs';

const c=targets(JSON.parse(readFileSync(process.argv[2],'utf8')));
if(process.argv[3]!==c.firebaseProject)throw Error('Repeat the explicit staging project ID to provision fixtures');
const mode=process.argv[4];
if(process.argv.length>5||mode&&mode!=='--libraries-only')throw Error('Expected optional --libraries-only');
const path='projects/'+c.firebaseProject+'/databases/(default)/documents';
const endpoint='https://firestore.googleapis.com/v1/'+path;
const scalar=value=>typeof value==='string'?{stringValue:value}:typeof value==='number'?{integerValue:String(value)}:
  Array.isArray(value)?{arrayValue:{values:value.map(scalar)}}:{mapValue:{fields:encode(value)}};
const encode=value=>Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,scalar(entry)]));
const item=(id,title)=>({id,title,number:'1',trt:'1:00',notes:'SYNTHETIC STAGING ONLY'});
const flow={id:'stage-flow',type:'PROGRAM_FLOW',title:'Synthetic Flow',formalStart:'9:00 AM',
  sections:[{id:'first',title:'Warmup',items:[item('opening','Opening cue')]}],standaloneItems:[item('closing','Closing cue')],
  entryOrder:['section:first','item:closing']};
const sequence={id:'stage-sequence',type:'PROGRAM_SEQUENCE',title:'Synthetic Sequence',
  sections:[{id:'takes',items:[item('take-1','TAKE ONE'),item('take-2','TAKE TWO')]}]};
const docs=mode==='--libraries-only'?libraryFixtures(c.origin):{
  'guides/stage-flow':flow,
  'guides/stage-sequence':sequence,
  'guides/stage-delete':{...flow,id:'stage-delete',title:'Synthetic deletion test'},
  ...libraryFixtures(c.origin)
};
const token=execFileSync('gcloud',['auth','print-access-token','--project',c.firebaseProject],{encoding:'utf8'}).trim();
for(const [name,data] of Object.entries(docs)){
  const response=await fetch(endpoint+':commit',{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({writes:[{update:{name:path+'/'+name,fields:encode(data)},currentDocument:{exists:false}}]})
  });
  if(response.ok){console.log('PASS created',name);continue;}
  if([400,409,412].includes(response.status)){
    const existing=await fetch(endpoint+'/'+name,{redirect:'error',headers:{Authorization:'Bearer '+token}});
    if(existing.ok){console.log('PASS retained existing fixture',name);continue;}
  }
  throw Error('Provisioning failed for '+name+' with HTTP '+response.status);
}
