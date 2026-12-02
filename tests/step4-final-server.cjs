const assert=require('node:assert/strict');
const {join}=require('node:path');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {buildSync}=require('esbuild');
const {Miniflare,Response:LocalResponse}=require('miniflare');
const WS=require('ws');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {doc,setDoc}=require('firebase/firestore');
require('../live-model.js');

const fixture=crypto.randomUUID().slice(0,8), id='server-'+fixture, flow='flow-'+fixture;
const projectId='demo-ssg-step4';
const directory=mkdtempSync(join(tmpdir(),'ssg-workerd-'));
const scriptPath=join(directory,'worker.mjs');
buildSync({entryPoints:['worker/index.mjs'],outfile:scriptPath,bundle:true,format:'esm',platform:'browser',external:['cloudflare:workers']});
let runtime,base,checkpointGate;
async function relayToEmulator(request){
  const url=new URL(request.url);
  assert.equal(url.hostname,'127.0.0.1');
  assert(['8187','9199'].includes(url.port));
  if(checkpointGate&&url.pathname.endsWith(':commit')){
    const gate=checkpointGate;
    checkpointGate=null;
    gate.arrival.resolve();
    await gate.release.promise;
  }
  const response=await fetch(url,{method:request.method,headers:Object.fromEntries(request.headers),
    ...(request.body?{body:await request.arrayBuffer()}:{})});
  return new LocalResponse(response.body,{status:response.status,headers:Object.fromEntries(response.headers)});
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const filePath=SSGLiveModel.fieldKey(['item','cue','notes']);
let passed=0;
const check=async(name,use)=>{await use();passed++;console.log('PASS',name);};
async function begin(){
  runtime=new Miniflare({modules:true,modulesRoot:directory,scriptPath,host:'127.0.0.1',compatibilityDate:'2025-09-01',
    bindings:{ENVIRONMENT:'local',FIREBASE_PROJECT:projectId,FIREBASE_WEB_API_KEY:'demo-api-key',AUTH_LEASE_MS:'3000',
      FRONTEND_ORIGIN:'http://127.0.0.1:8764'},
    outboundService:relayToEmulator,
    durableObjects:{PROGRAMS:{className:'LiveProgram',useSQLite:true}},durableObjectsPersist:join(directory,'sqlite')});
  base=new URL(await runtime.ready);
}
async function signup(kind){
  const response=await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:fixture+'-'+kind+'@example.invalid',password:'synthetic-only-pw',returnSecureToken:true})
  });
  assert(response.ok);
  return response.json();
}
function action(program,name,token,body){
  return fetch(new URL('programs/'+program+'/'+name,base),{
    method:'POST',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})
  });
}
function stream(program,token){
  const target=new URL('programs/'+program+'/socket',base);
  target.protocol='ws:';
  return new Promise((resolve,reject)=>{
    const socket=new WS(target,['ssg-live-v1',token]);
    const queue=[],waiters=[];
    const timer=setTimeout(()=>{socket.terminate();reject(Error('No WebSocket admission response'));},5000);
    socket.on('unexpected-response',(_request,response)=>{
      clearTimeout(timer);
      response.resume();
      reject(Object.assign(Error('WebSocket denied'),{status:response.statusCode}));
    });
    socket.on('error',error=>{clearTimeout(timer);reject(error);});
    socket.on('message',data=>{
      const frame=JSON.parse(data.toString());
      if(waiters.length)waiters.shift()(frame);
      else queue.push(frame);
    });
    socket.on('open',()=>{
      clearTimeout(timer);
      resolve({socket,take:()=>queue.length?Promise.resolve(queue.shift()):new Promise((done,fail)=>{
        const timeout=setTimeout(()=>fail(Error('No WebSocket frame')),5000);
        waiters.push(value=>{clearTimeout(timeout);done(value);});
      })});
    });
  });
}
async function result(conn,batch){
  conn.socket.send(JSON.stringify(batch));
  for(let i=0;i<10;i++){
    const frame=await conn.take();
    if(frame.type==='result')return frame;
  }
  throw Error('Mutation result not observed');
}

(async()=>{
  const env=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8187}});
  try{
    await begin();
    const editor=await signup('editor'), viewer=await signup('viewer');
    const fixtureGuide={title:'Protected',type:'PROGRAM_SEQUENCE',
      sections:[{id:'section',items:[{id:'cue',notes:'Original'}]}]};
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      await setDoc(doc(db,'users',editor.localId),{role:'officer'});
      await setDoc(doc(db,'guides',id),{...fixtureGuide,id});
      await setDoc(doc(db,'guides',flow),{...fixtureGuide,id:flow,type:'PROGRAM_FLOW'});
    });
    await check('protected Sequence, invalid credentials and wrong program admission',async()=>{
      await assert.rejects(stream(id,viewer.idToken),{status:403});
      await assert.rejects(stream(id,'invalid.token.fake'),{status:401});
      await assert.rejects(stream(id+'-missing',editor.idToken),{status:404});
      assert.equal((await action(id,'start',viewer.idToken)).status,403);
      const readonly=await stream(flow,viewer.idToken);
      await readonly.take();
      const closed=new Promise(resolve=>readonly.socket.once('close',resolve));
      readonly.socket.send('{}');
      assert.equal(await closed,4003);
    });
    assert.equal((await action(id,'seed',editor.idToken)).status,200);
    assert.equal((await action(flow,'seed',editor.idToken)).status,200);
    let conn=await stream(id,editor.idToken);
    const initial=(await conn.take()).state;
    const builder=(changes,extra={})=>({id:crypto.randomUUID(),client:editor.localId+':'+fixtureUuid,
      sequence:1,generation:initial.generation,changes,...extra});
    const fixtureUuid=crypto.randomUUID();
    const notes=value=>({[filePath]:{expected:'',value}});
    await check('typed operation validation and canonical structural references',async()=>{
      const invalid=[
        builder(notes(123)), builder(notes('x'.repeat(32001))),builder(notes('text'),{revision:123}),
        builder(notes('text'),{client:viewer.localId+':'+fixtureUuid}),
        builder({[SSGLiveModel.fieldKey(['item','cue','role'])]:{expected:'',value:'admin'}}),
        builder({layout:{expected:'',value:{sections:[{id:'section',items:['cue','missing']}],items:[],order:null}}}),
        builder({layout:{expected:'',value:{sections:[{id:'section',items:['cue','cue']}],items:[],order:null}}})
      ];
      for(const batch of invalid)assert.equal((await result(conn,batch)).error,400);
      assert.equal((await result(conn,builder(notes('other generation'),{generation:crypto.randomUUID()}))).conflict,'generation');
      const wrong=await stream(flow,editor.idToken);
      await wrong.take();
      assert.equal((await result(wrong,builder(notes('cross-program replay')))).conflict,'generation');
      wrong.socket.close();
    });
    const accepted=builder(notes('Canonical value'));
    await check('committed delta, idempotent retry, forged receipt and checkpoint',async()=>{
      assert.equal((await result(conn,accepted)).committed,true);
      assert.equal((await result(conn,accepted)).committed,true);
      assert.equal((await result(conn,builder(notes('forged receipt')))).conflict,'receipt');
      const stale=builder(notes('stale edit'),{sequence:2});
      assert.equal((await result(conn,stale)).conflict,filePath);
      const invalid=await action(id,'checkpoint',editor.idToken,{title:'Client data',revision:0});
      assert.equal(invalid.status,400);
      const response=await action(id,'checkpoint',editor.idToken);
      assert.equal(response.status,200);
      const guide=await response.json();
      assert.equal(guide.sections[0].items[0].notes,'Canonical value');
      assert.equal(guide._liveCheckpoint.revision,1);
      const latest=await fetch('http://127.0.0.1:8187/v1/projects/'+projectId+'/databases/(default)/documents/guides/'+id,
        {headers:{Authorization:'Bearer '+editor.idToken}});
      assert.equal(latest.status,200);
      assert.equal((await latest.json()).fields._liveCheckpoint.mapValue.fields.revision.integerValue,'1');
      await env.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),'guides',id),{
        _liveCheckpoint:{...guide._liveCheckpoint,revision:42}
      },{merge:true}));
      assert.equal((await action(id,'checkpoint',editor.idToken)).status,409);
    });
    await check('shared start and SQLite restart recovery',async()=>{
      const [first,second]=await Promise.all([action(id,'start',editor.idToken),action(id,'start',editor.idToken)]);
      const started=(await first.json()).startedAt;
      assert(started>0);
      assert.equal((await second.json()).startedAt,started);
      conn.socket.close();
      await runtime.dispose();
      await begin();
      conn=await stream(id,editor.idToken);
      const restored=(await conn.take()).state;
      assert.equal(restored.startedAt,started);
      assert.equal(restored.generation,initial.generation);
      assert.equal(restored.revision,2);
      assert.equal(restored.fields[filePath].value,'Canonical value');
      assert.equal((await result(conn,accepted)).committed,true);
    });
    await check('deleted records cannot be revived and oversized operations close the socket',async()=>{
      const deletion=builder({
        [filePath]:{expected:accepted.id,deleted:true},
        layout:{expected:'',value:{sections:[{id:'section',items:[]}],items:[],order:null}}
      },{sequence:2});
      assert.equal((await result(conn,deletion)).committed,true);
      const resurrection=builder({
        [filePath]:{expected:deletion.id,value:'Revived'},
        layout:{expected:deletion.id,value:{sections:[{id:'section',items:['cue']}],items:[],order:null}}
      },{sequence:3});
      assert.equal((await result(conn,resurrection)).conflict,'deleted-record');
      const close=new Promise(resolve=>conn.socket.once('close',resolve));
      conn.socket.send('x'.repeat(262145));
      assert.equal(await close,4009);
    });
    await check('a blocked Firestore checkpoint cannot stall live edits or reorder persistence',async()=>{
      const peer=await stream(flow,editor.idToken);
      const snapshot=(await peer.take()).state;
      const gate={arrival:Promise.withResolvers(),release:Promise.withResolvers()};
      checkpointGate=gate;
      const first=action(flow,'checkpoint',editor.idToken);
      try{
        await Promise.race([gate.arrival.promise,sleep(2500).then(()=>{throw Error('Checkpoint commit did not arrive');})]);
        const batch=builder(notes('LIVE WHILE FIRESTORE WAITS'),{generation:snapshot.generation});
        const accepted=await Promise.race([result(peer,batch),sleep(1500).then(()=>{throw Error('Live operation waited on Firestore');})]);
        assert.equal(accepted.committed,true);
        const second=action(flow,'checkpoint',editor.idToken);
        gate.release.resolve();
        const [old,newer]=await Promise.all([first,second]);
        assert.equal((await old.json())._liveCheckpoint.revision,0);
        assert.equal((await newer.json())._liveCheckpoint.revision,1);
        const latest=await fetch('http://127.0.0.1:8187/v1/projects/'+projectId+'/databases/(default)/documents/guides/'+flow,
          {headers:{Authorization:'Bearer '+editor.idToken}});
        assert.equal((await latest.json()).fields._liveCheckpoint.mapValue.fields.revision.integerValue,'1');
      }finally{
        gate.release.resolve();
        peer.socket.close();
      }
    });
    await check('role revocation blocks the existing socket at lease expiry and rejects admission',async()=>{
      conn=await stream(id,editor.idToken);
      const snapshot=await conn.take();
      await env.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),'users',editor.localId),{role:'viewer'}));
      await assert.rejects(stream(id,editor.idToken),{status:403});
      await sleep(snapshot.leaseRemaining+50);
      const close=new Promise(resolve=>conn.socket.once('close',resolve));
      conn.socket.send('{}');
      assert.equal(await close,4001);
      assert.equal((await action(id,'checkpoint',editor.idToken)).status,403);
    });
    console.log('PASS '+passed+' local Workerd server scenario groups');
  }finally{
    await runtime?.dispose();
    await env.cleanup();
    rmSync(directory,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
