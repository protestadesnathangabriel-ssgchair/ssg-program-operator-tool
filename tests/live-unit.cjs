const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../live-model.js');
require('../live-client.js');
require('../live-clock.js');
const model=SSGLiveModel;
const sample={id:'sample',title:'Original',type:'PROGRAM_SEQUENCE',sections:[{id:'s',items:[{id:'a',title:'A',notes:'OLD'},{id:'b',title:'B'}]}]};
const next=(guide,change)=>{const copy=structuredClone(guide);change(copy);return copy;};
const operation=(base,after,state,client='client',sequence=1)=>({id:crypto.randomUUID(),client,sequence,
  generation:state.generation,changes:model.changes(base,after,state)});

test('independent fields merge, duplicate retries are idempotent, stale revisions conflict',()=>{
  const initial=model.seed(sample);
  const notes=operation(sample,next(sample,g=>g.sections[0].items[0].notes='FIRST'),initial,'one');
  const title=operation(sample,next(sample,g=>g.sections[0].items[0].title='SECOND'),initial,'two');
  const stale=operation(sample,next(sample,g=>g.sections[0].items[0].notes='THIRD'),initial,'three');
  assert.equal(Object.keys(notes.changes).length,1);
  const accepted=model.apply(initial,notes,'officer-a').state;
  const joined=model.apply(accepted,title,'officer-b').state;
  assert.equal(model.apply(joined,notes,'officer-a').duplicate,true);
  assert.equal(joined.revision,2);
  assert.deepEqual(model.guide(joined).sections[0].items[0],{id:'a',title:'SECOND',notes:'FIRST'});
  assert(model.apply(joined,stale,'officer-c').conflict);
  assert.equal(model.apply({...joined,generation:'new'},stale,'officer-c').conflict,'generation');
});

test('atomic layout moves retain identity and deletion conflicts with stale edits',()=>{
  const initial=model.seed(sample);
  const moved=next(sample,g=>{g.standaloneItems=[g.sections[0].items.shift()];g.entryOrder=['item:a','section:s'];});
  const move=operation(sample,moved,initial,'move');
  const updated=model.apply(initial,move,'officer').state;
  assert.equal(model.guide(updated).standaloneItems[0].id,'a');
  const deleted=next(moved,g=>{g.standaloneItems=[];g.entryOrder=['section:s'];});
  const deletion=operation(moved,deleted,updated,'delete');
  const stale=operation(moved,next(moved,g=>g.standaloneItems[0].link='https://example.invalid'),updated,'edit');
  const result=model.apply(updated,deletion,'officer').state;
  assert.equal(model.apply(result,stale,'officer').state,undefined);
  assert.deepEqual(model.guide(result).entryOrder,['section:s']);
});

test('coalescing publishes during input, retries the same ID and keeps the latest edit',async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let state=model.seed(sample), callback, busy=true;
  const attempts=[], snapshots=[];
  const api={
    subscribe(_id,receive){callback=receive;queueMicrotask(()=>receive(state,true));return()=>{};},
    async commit(_id,batch,uid){
      attempts.push(batch.id);
      if(busy){busy=false;throw Object.assign(Error('temporary'),{code:'unavailable'});}
      const result=model.apply(state,batch,uid);
      state=result.state;
      callback(state,true);
      return result;
    },
    async checkpoint(){return model.guide(state);}
  };
  const data=new Map(), store={read:async key=>data.get(key),write:async(key,value)=>data.set(key,value)};
  const client=SSGLiveClient.connect({api,baseline:sample,uid:'officer',client:'test',
    store,editor:true,onState:guide=>snapshots.push(guide),onStatus:()=>{}});
  try{
    await sleep(20);
    let previous=sample;
    for(let i=0;i<15;i++){
      const edited=next(previous,g=>g.sections[0].items[0].notes='TEXT '+i);
      client.edit(previous,edited);
      previous=edited;
      await sleep(60);
    }
    assert(attempts.length>=2);
    assert.equal(attempts[0],attempts[1]);
    const saved=await client.save();
    assert.equal(saved.sections[0].items[0].notes,'TEXT 14');
    assert.equal(client.pending(),0);
    assert(snapshots.length>1);
  }finally{client.close();}
});

test('Manila midnight, inactive timing and simulated device clock adjustment',()=>{
  const midnight=Date.parse('2026-04-30T16:00:00.000Z');
  const start=midnight-5000;
  const previous=SSGLiveClock.read(midnight-1000,start), next=SSGLiveClock.read(midnight,start);
  assert.match(previous.date,/Apr 30/);
  assert.match(next.date,/May 1/);
  assert.match(previous.clock,/11:59:59 PM/);
  assert.match(next.clock,/12:00:00 AM/);
  assert.equal(next.elapsed,5000);
  assert.equal(SSGLiveClock.read(midnight,null).elapsed,null);
  const offset=SSGLiveClock.estimateOffset(midnight,midnight+180000-50,100);
  assert.equal(offset,-180000);
  assert.equal(SSGLiveClock.serverNow({wall:midnight,monotonic:10},midnight+540000,1010),midnight+1000);
});

test('a stale snapshot cannot clear a newer unacknowledged batch',async()=>{
  let state=model.seed(sample), receive;
  const sent=[];
  const store={read:async()=>null,write:async()=>{}};
  const engine=SSGLiveClient.connect({
    api:{
      subscribe(_id,next){receive=next;queueMicrotask(()=>next(state,true));return()=>{};},
      async commit(_id,batch){sent.push(batch);return {committed:true};}
    },
    baseline:sample,uid:'officer',client:'test',store,editor:true,onState:()=>{},onStatus:()=>{}
  });
  const until=async condition=>{
    for(let i=0;i<80;i++){
      if(condition())return;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail('Expected synchronization event');
  };
  try{
    await until(()=>Boolean(receive));
    const first=next(sample,g=>g.title='First');
    engine.edit(sample,first);
    await until(()=>sent.length===1);
    const second=next(first,g=>g.title='Second');
    engine.edit(first,second);
    const initial=state;
    state=model.apply(state,sent[0],'officer').state;
    receive(state,true);
    receive(initial,true);
    assert.equal(engine.pending(),1);
    assert.equal(engine.current().title,'Second');
    await until(()=>sent.length===2);
    state=model.apply(state,sent[1],'officer').state;
    receive(state,true);
    assert.equal(engine.pending(),0);
  }finally{engine.close();}
});

test('typed storage codec round-trips mixed order and immutable field identities',()=>{
  require('../live-schema.js');
  const layout={
    sections:[{id:'one',items:['a','b']},{id:'two',items:['d']}],
    items:['opening','close'],
    order:['item:opening','section:two','section:one','item:close']
  };
  const packed=SSGLiveSchema.pack(layout);
  assert.equal(packed.order,'I:opening;S:two;I:d;!S:one;I:a;I:b;!I:close;');
  const restored=SSGLiveSchema.unpack(packed);
  assert.deepEqual(restored.order,layout.order);
  assert.deepEqual(restored.sections,[layout.sections[1],layout.sections[0]]);
  assert.throws(()=>SSGLiveSchema.pack({...layout,items:['invalid/id'],order:[]}),/identifier/);
  const original=SSGLiveModel.seed({id:'guide',type:'PROGRAM_FLOW',title:'Typed',visibility:'PUBLIC',
    sections:[],standaloneItems:[{id:'opening',number:'',notes:'Keep',role:'admin'}]});
  const typed=SSGLiveSchema.group(original.fields);
  assert.deepEqual(Object.keys(typed.get('i_opening').fields),['number','notes']);
  assert.equal(typed.get('meta').fields.visibility,undefined);
  const reassembled={layout:original.fields.layout};
  for(const record of typed.values())SSGLiveSchema.append(reassembled,record);
  assert.deepEqual(reassembled,original.fields);
});

test('socket failure during commit keeps reconnect scheduled and retries the same sealed operation',async()=>{
  let state=model.seed(sample), failSocket, receive, admissions=0;
  const sent=[];
  const engine=SSGLiveClient.connect({
    api:{
      subscribe(_id,next,fail){
        admissions++;
        receive=next;
        failSocket=fail;
        queueMicrotask(()=>next(state,true));
        return ()=>{};
      },
      async commit(_id,batch){
        sent.push(batch.id);
        if(sent.length===1){
          const unavailable=Object.assign(Error('socket closed'),{code:'unavailable'});
          failSocket(unavailable);
          throw unavailable;
        }
        state=model.apply(state,batch,'officer').state;
        receive(state,true);
        return {committed:true};
      }
    },
    baseline:sample,uid:'officer',client:'test',store:{read:async()=>null,write:async()=>{}},
    editor:true,onState:()=>{},onStatus:()=>{}
  });
  try{
    await new Promise(resolve=>setTimeout(resolve,25));
    engine.edit(sample,next(sample,g=>g.title='Resent after reconnect'));
    for(let i=0;i<70&&engine.pending();i++)await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(admissions,2);
    assert.equal(sent.length,2);
    assert.equal(sent[0],sent[1]);
    assert.equal(engine.pending(),0);
    assert.equal(model.guide(state).title,'Resent after reconnect');
  }finally{engine.close();}
});

test('slow IndexedDB writes coalesce without sending a batch before it is saved',async()=>{
  let state=model.seed(sample), receive, latest, writes=0;
  const first=Promise.withResolvers();
  const store={read:async()=>null,async write(_key,value){
    if(++writes===1)await first.promise;
    latest=structuredClone(value);
  }};
  const engine=SSGLiveClient.connect({
    api:{
      subscribe(_id,next){receive=next;queueMicrotask(()=>next(state,true));return()=>{};},
      async commit(_id,batch){
        assert.deepEqual(latest.queue.find(item=>item.id===batch.id),batch);
        state=model.apply(state,batch,'officer').state;
        receive(state,true);
        return {committed:true};
      },
      async checkpoint(){return model.guide(state);}
    },
    baseline:sample,uid:'officer',client:'test',store,editor:true,onState:()=>{},onStatus:()=>{}
  });
  try{
    await new Promise(resolve=>setTimeout(resolve,25));
    let previous=sample;
    for(let i=1;i<=60;i++){
      const edited=next(previous,g=>g.title='Burst '+i);
      engine.edit(previous,edited);
      previous=edited;
    }
    assert.equal(writes,1);
    first.resolve();
    assert.equal((await engine.save()).title,'Burst 60');
    assert.equal(engine.pending(),0);
    assert(writes<=3);
  }finally{
    first.resolve();
    engine.close();
  }
});

test('populated Guide edits survive a lost commit result and an independent peer revision',async()=>{
  const worker=await import('../worker/model.mjs');
  const uid='officer';
  const flow={id:'existing-flow',title:'Synthetic existing guide',type:'PROGRAM_FLOW',
    sections:[{id:'section',title:'Existing section',items:[{id:'nested',title:'Existing nested'}]}],
    standaloneItems:[{id:'cue',title:'Opening',media:'Synthetic Legacy Film',mediaUrl:'https://example.invalid/film'}],
    entryOrder:['item:cue','section:section']};
  let authoritative=worker.seed(flow,flow.id);
  const peer=next(flow,g=>g.sections[0].title='Remote revised section');
  authoritative=worker.apply(authoritative,operation(flow,peer,authoritative,uid+':'+crypto.randomUUID()),uid).state;
  const data=new Map(), attempts=[], seen=[];
  let receive, disconnect, release;
  const gate=new Promise(resolve=>{release=resolve;});
  let replay;
  const started=new Promise(resolve=>{replay=resolve;});
  const api={
    subscribe(_id,next,fail){receive=next;disconnect=fail;queueMicrotask(()=>next(worker.snapshot(authoritative),true));return()=>{};},
    async commit(_id,batch){
      attempts.push(batch.id);
      await gate;
      const applied=worker.apply(authoritative,batch,uid);
      assert(!applied.conflict,applied.conflict);
      if(applied.state)authoritative=applied.state;
      if(attempts.length===1){
        disconnect(Object.assign(Error('Lost commit result'),{code:'unavailable'}));
        replay();
        throw Object.assign(Error('Lost commit result'),{code:'unavailable'});
      }
      receive(worker.snapshot(authoritative),true);
      return {committed:true};
    },
    async checkpoint(){return model.guide(authoritative);}
  };
  const store={read:async key=>data.get(key),write:async(key,value)=>data.set(key,structuredClone(value))};
  const identity=uid+':'+crypto.randomUUID();
  const connect=()=>SSGLiveClient.connect({api,baseline:flow,uid,client:identity,store,editor:true,
    onState:guide=>seen.push(guide),onStatus:()=>{}});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  let client=connect();
  try{
    await settle();
    let previous=client.current();
    const edits=[
      g=>Object.assign(g.standaloneItems[0],{media:'',mediaUrl:''}),
      g=>{g.standaloneItems.push({id:'new',title:'Standalone'});g.entryOrder.push('item:new');},
      g=>{g.sections.push({id:'added',title:'New section',items:[]});g.entryOrder.push('section:added');},
      g=>g.sections[1].items.push({id:'inside',title:'Nested addition'})
    ];
    for(const edit of edits){
      const after=next(previous,edit);
      client.edit(previous,after);
      assert.deepEqual(client.current(),after);
      previous=after;
    }
    release();
    await started;
    await settle();
    client.close();
    client=connect();
    await settle();
    assert.deepEqual(client.current(),previous);
    assert.deepEqual(await client.save(),previous);
    assert.deepEqual(model.guide(worker.snapshot(authoritative)),previous);
    assert.equal(attempts.length,1,'receipt removes a committed batch after reconnect');
  }finally{client.close();}
});

test('adding then removing a Guide row before sending does not reject unrelated media clearing',async()=>{
  const worker=await import('../worker/model.mjs');
  const uid='officer', flow={id:'undo-flow',title:'Existing Guide',type:'PROGRAM_FLOW',
    standaloneItems:[{id:'cue',title:'Existing',media:'Synthetic Legacy Film'},{id:'old',title:'Seeded row'}]};
  let state=worker.seed(flow,flow.id);
  const api={
    subscribe(_id,receive){queueMicrotask(()=>receive(worker.snapshot(state),true));this.receive=receive;return()=>{};},
    async commit(_id,batch){
      try{state=worker.apply(state,batch,uid).state;}
      catch(error){throw Object.assign(error,{code:'invalid-argument'});}
      this.receive(worker.snapshot(state),true);
      return {committed:true};
    },
    async checkpoint(){return model.guide(state);}
  };
  const client=SSGLiveClient.connect({api,baseline:flow,uid,client:uid+':'+crypto.randomUUID(),editor:true,
    store:{read:async()=>null,write:async()=>{}},onState:()=>{},onStatus:()=>{}});
  try{
    await new Promise(resolve=>setImmediate(resolve));
    const added=next(client.current(),g=>{
      g.standaloneItems[1].title='Edited before removal';
      g.standaloneItems.push({id:'temporary',title:'Temporary'});
    });
    client.edit(client.current(),added);
    const cleared=next(added,g=>{g.standaloneItems.splice(1);g.standaloneItems[0].media='';});
    client.edit(added,cleared);
    assert.deepEqual(await client.save(),cleared);
  }finally{client.close();}
});

test('a competing layout version keeps the rejected Guide addition in explicit recovery',async()=>{
  const worker=await import('../worker/model.mjs');
  const uid='officer';
  const flow={id:'conflicted-flow',type:'PROGRAM_FLOW',title:'Existing',sections:[
    {id:'existing-section',title:'Section',items:[{id:'existing-item',title:'Cue'}]}
  ]};
  let state=worker.seed(flow,flow.id);
  let receive, status, checkpointCalls=0;
  const api={
    subscribe(_id,callback){receive=callback;queueMicrotask(()=>receive(worker.snapshot(state),true));return()=>{};},
    async commit(_id,batch){
      const result=worker.apply(state,batch,uid);
      assert.equal(result.conflict,'layout');
      return result;
    },
    async checkpoint(){checkpointCalls++;}
  };
  const client=SSGLiveClient.connect({api,baseline:flow,uid,client:uid+':'+crypto.randomUUID(),
    editor:true,store:{read:async()=>null,write:async()=>{}},onState:()=>{},onStatus:value=>{status=value;}});
  try{
    await new Promise(resolve=>setImmediate(resolve));
    const before=client.current();
    const local=next(before,g=>g.standaloneItems.push({id:'local-addition',title:'Local'}));
    client.edit(before,local);
    assert.equal(client.current().standaloneItems[0].id,'local-addition');
    const peer=next(before,g=>g.sections[0].items.push({id:'peer-addition',title:'Peer'}));
    state=worker.apply(state,operation(before,peer,state,uid+':'+crypto.randomUUID()),uid).state;
    receive(worker.snapshot(state),true);
    await assert.rejects(client.save(),/Download conflicting edits/);
    assert.equal(status,'Conflict');
    assert.equal(checkpointCalls,0);
    assert.equal(client.recovery().recoveries[0].changes.layout.value.items[0],'local-addition');
    assert.equal(client.current().sections[0].items[1].id,'peer-addition');
  }finally{client.close();}
});
