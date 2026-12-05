const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {webcrypto} = require('node:crypto');

const source = readFileSync(join(__dirname, '..', 'firebase-adapter.js'), 'utf8');
const uid = 'synthetic-user';
const backend = new Map([
  ['users/'+uid,{role:'officer'}],
  ['mediaLibrary/media-1',{name:'Synthetic media asset',duration:'01:35'}],
  ['songLibrary/song-1',{title:'Synthetic song',durationSeconds:0,trtSeconds:72}],
  ['songLibrary/song-2',{title:'Synthetic source without duration',durationSeconds:true,trt:'75 milliseconds'}],
  ['songLibrary/song-3',{title:'Synthetic decimal duration',durationSeconds:'85.5'}]
]);
const doc = (key, id) => ({id,exists:backend.has(key),data:()=>structuredClone(backend.get(key))});
let roleReads=0,searchQueries=0;
const database = {collection(name) {
  const prefix = name+'/';
  return {
    doc(id){
      const key=prefix+id;
      return {
        get:async()=>{if(name==='users')roleReads++;return doc(key,id);},
        set:async record=>backend.set(key,structuredClone(record))
      };
    },
    where(_field,_operator,term){
      searchQueries++;
      return {limit:()=>({get:async()=>({docs:[...backend.keys()].filter(key=>key.startsWith(prefix)).map(key=>doc(key,key.slice(prefix.length))).filter(row=>JSON.stringify(row.data()).toLowerCase().includes(term))})})};
    }
  };
}};
const auth = {currentUser:{uid},onAuthStateChanged:callback=>callback(auth.currentUser)};
const firebase = {apps:[{}],auth:()=>auth,firestore:()=>database};
firebase.auth.GoogleAuthProvider = class {setCustomParameters(){}};
firebase.firestore.FieldValue = {serverTimestamp:()=>1234};
const window = {};
runInNewContext(source,{firebase,window,crypto:webcrypto,console});
const call = (method,args) => new Promise((resolve,reject)=>window.google.script.run
  .withSuccessHandler(resolve).withFailureHandler(reject).apiCall(method,args));

(async()=>{
  const template = await call('getCPFCTemplate',[]);
  assert(template.sections.some(section=>section.items.length));
  const order=['item:opening','section:middle'];
  const guide={
    id:'synthetic-guide',title:'Synthetic guide',type:'PROGRAM_FLOW',entryOrder:order,
    autoNumber:false, sections:[{id:'middle',title:'Middle block',number:'',manualNumber:true,
      items:[{id:'main-cue',number:'',title:'Main cue',_manualTrt:true,trt:'03:00',color:'#19245e'}]}],
    standaloneItems:[{id:'opening',number:'1',title:'Opening',_manualStart:true,startTime:'8:30 AM'}]
  };
  await call('saveGuide',[guide]);
  await call('publishGuideDraft',[guide]);
  for(const persisted of [backend.get('guides/'+guide.id),backend.get('guideLiveDrafts/'+guide.id).state]){
    assert.deepEqual(persisted.entryOrder,order);
    assert.equal(persisted.autoNumber,false);
    assert.equal(persisted.sections[0].number,'');
    assert.equal(persisted.sections[0].items[0].number,'');
    assert.equal(persisted.sections[0].items[0].id,'main-cue');
    assert.equal(persisted.sections[0].items[0].color,'#19245e');
    assert.equal(persisted.standaloneItems[0]._manualStart,true);
  }
  const beforeReads=roleReads, beforeQueries=searchQueries;
  const assets=await call('searchProgramAssets',['synthetic']);
  assert.equal(roleReads-beforeReads,1);
  assert.equal(searchQueries-beforeQueries,2);
  assert.equal(assets.find(asset=>asset.id==='media-1').durationSeconds,95);
  assert.equal(assets.find(asset=>asset.id==='song-1').durationSeconds,72);
  assert.equal(assets.find(asset=>asset.id==='song-2').durationSeconds,null);
  assert.equal(assets.find(asset=>asset.id==='song-3').durationSeconds,85.5);
  backend.set('users/'+uid,{role:'viewer'});
  assert.equal((await window.SSGFirebase.validateCurrentUser()).role,'viewer');
  for(const method of ['saveGuide','publishGuideDraft','searchProgramAssets','getOfficerRequests']){
    await assert.rejects(call(method,[guide]),{code:'AUTH_FORBIDDEN'});
  }
  auth.currentUser={uid,isAnonymous:true};
  await assert.rejects(window.SSGFirebase.validateCurrentUser(),{code:'AUTH_REQUIRED'});
  console.log('PASS Actual Firebase adapter with synthetic SDK for roles, template, guide and draft writes, and library metadata');
})().catch(error=>{console.error(error);process.exitCode=1;});
