/* Program-scoped queue and acknowledged remote state. The first edit starts the batch deadline. */
((root) => {
  function storage() {
    const opened=new Promise((resolve,reject)=>{
      const request=indexedDB.open('ssg-live-pending-v1',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('queues');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    async function access(mode,action) {
      const db=await opened;
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('queues',mode), req=action(tx.objectStore('queues'));
        tx.oncomplete=()=>resolve(req.result);
        tx.onabort=()=>reject(tx.error);
      });
    }
    return {read:key=>access('readonly',store=>store.get(key)),
      write:(key,value)=>access('readwrite',store=>store.put(value,key))};
  }

  const fatal = error => ['permission-denied','unauthenticated','not-found','failed-precondition','invalid-argument','resource-exhausted']
    .includes(String(error?.code||'').split('/').pop());

  function connect({api, baseline, uid, client, store, onState, onStatus, editor=false}) {
    const model=SSGLiveModel;
    const id=baseline.id, key=JSON.stringify([uid,id,client]);
    let remote=null, projection=null, queue=[], recoveries=[], sequence=0;
    let closed=false, busy=false, sealed='', awaiting='', ready=false, confirmed=false, blocked=false;
    let timer=null, retry=null, ackTimer=null, retryDelay=300, unsubscribe, durability=Promise.resolve(), storageFailed=false;
    let early=baseline, lastInput=-Infinity, burst=false;
    let writing=false, nextWrite=null, retries=0, saveThrough=0, persistTimer=null;
    const online=()=>globalThis.navigator?.onLine!==false;
    const trace=root.SSGStagingTrace;
    const version=value=>value===''||/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)?value:null;
    const report=(kind,extra)=>trace?.record(kind,{pending:queue.length,revision:remote?.revision??null,...extra});
    function reportBatch(type,batch){
      if(!trace?.active)return;
      const keys=Object.keys(batch.changes);
      const counts={};
      for(const key of keys){
        const change=batch.changes[key];
        const field=key==='layout'?'layout':model.pathOf(key).at(-1);
        const name=change.deleted?'delete':
          ['media','mediaUrl','link'].includes(field)?(change.value===''?'media-clear':'media'):field==='trt'||field==='layout'?field:'field';
        counts[name]=(counts[name]||0)+1;
      }
      const expected=[...new Set(keys.map(key=>version(batch.changes[key].expected)))];
      const layout=batch.changes.layout?.value, current=remote?.fields.layout.value;
      const size=value=>({sections:value.sections.length,standalone:value.items.length,
        nested:value.sections.reduce((total,section)=>total+section.items.length,0)});
      report(type,{mutation:version(batch.id),operations:counts,expectedVersions:expected.slice(0,12),
        omittedVersions:Math.max(0,expected.length-12),layout:layout?{
          expectedVersion:version(batch.changes.layout.expected),before:current?size(current):null,after:size(layout)
        }:undefined});
    }
    function status() {
      onStatus(blocked?'Sync failed':recoveries.length?'Conflict':storageFailed?'Local storage unavailable':
        !online()?'Offline':!confirmed?'Reconnecting':queue.length||busy?'Syncing':'Live');
    }
    function persist() {
      clearTimeout(persistTimer);
      persistTimer=null;
      if(!editor) return;
      const cached=remote?{...remote,startedAt:remote.startedAt?.toMillis?.()??remote.startedAt,updatedAt:null}:null;
      if(!nextWrite){
        nextWrite={};
        durability=new Promise(resolve=>{nextWrite.done=resolve;});
      }
      nextWrite.value={queue:queue.slice(),recoveries:recoveries.slice(),sequence,cached,early:early===baseline?null:early};
      if(!writing)writePending();
    }
    async function writePending(){
      writing=true;
      while(nextWrite){
        const pending=nextWrite;
        nextWrite=null;
        try{await store.write(key,pending.value);report('durable');}
        catch{storageFailed=true;report('storageFailed');status();}
        finally{pending.done();}
      }
      writing=false;
    }
    function projected() {
      let state=remote;
      if (!state) return null;
      for (const batch of queue) {
        const optimistic=model.apply(state,batch,uid,true);
        if(optimistic.state) state=optimistic.state;
      }
      return state;
    }
    function emit() {
      projection=projected();
      if(projection&&!closed) onState(model.guide(projection),projection);
      status();
    }
    function accept(state) {
      if(!state) return;
      if(remote && state.generation===remote.generation && state.revision<remote.revision){report('staleSnapshot',{incoming:state.revision});return;}
      if(remote && state.generation!==remote.generation && queue.length) {
        report('generationChanged',{incoming:state.revision});
        recoveries.push(...queue);
        queue=[];
        persist();
      }
      remote=state;
      const remaining=queue.filter(batch=>batch.generation!==state.generation ||
        (state.receipts[batch.client]||0)<batch.sequence);
      if(remaining.length!==queue.length){
        if(trace?.active)for(const batch of queue)if(!remaining.includes(batch))report('acknowledged',{mutation:version(batch.id),acknowledgedRevision:state.revision});
        queue=remaining;persist();
      }
      if(awaiting&&!queue.some(batch=>batch.id===awaiting)){
        awaiting='';
        clearTimeout(ackTimer);
      }
    }
    function retryLater(action) {
      retries++;
      clearTimeout(retry);
      retry=setTimeout(()=>{retry=null;action();},retryDelay+Math.floor(Math.random()*150));
      retryDelay=Math.min(15000,retryDelay*2);
    }
    function schedule() {
      if(closed || blocked || busy || awaiting || timer || retry || !confirmed || !online() || !queue.length) return;
      const windowMs=burst?420:180;
      const age=queue[0].queuedAt===undefined?0:Math.max(0,Date.now()-queue[0].queuedAt);
      timer=setTimeout(()=>{timer=null;flush();},Math.max(0,windowMs-age));
    }
    async function flush() {
      if(closed || blocked || busy || awaiting || !confirmed || !online() || !queue.length) return;
      const batch=queue[0];
      sealed=batch.id;
      awaiting=batch.id;
      busy=true;
      status();
      let failed=false;
      try {
        if(persistTimer!==null)persist();
        await durability;
        reportBatch('sent',batch);
        const result=await api.commit(id,batch,uid);
        if(result.conflict){
          const category=['layout','generation','receipt','deleted-record'].includes(result.conflict)?result.conflict:'field-version';
          report('conflict',{mutation:version(batch.id),category});
          // Preserve every dependent edit. A later operation may have been based on this batch.
          recoveries.push(...queue);
          queue=[];
          awaiting='';
          persist();
        }else {
          report('commitResult',{mutation:version(batch.id)});
          if(result.state)accept(result.state);
          if(awaiting)ackTimer=setTimeout(()=>{awaiting='';schedule();},3000);
          retryDelay=300;
        }
      } catch(error) {
        failed=true;
        awaiting='';
        if(trace){
          const code=String(error?.code||'').split('/').pop();
          report('commitFailure',{mutation:version(batch.id),category:fatal(error)?code:'transport'});
        }
        if(fatal(error)){blocked=true;unsubscribe?.();console.warn('Live write rejected:',error.code);}
        else if(confirmed) retryLater(flush);
      } finally {
        busy=false;
        emit();
        if(!failed) schedule();
      }
    }
    async function subscribe() {
      if(closed||blocked) return;
      unsubscribe?.();
      try {
        unsubscribe=api.subscribe(id,(state,server,frame)=>{
          if(closed||blocked) return;
          if(!server){
            confirmed=false;
            status();
            return;
          }
          if(state) {
            accept(state);
            report('serverState',{frame:frame==='delta'?'delta':'snapshot'});
            confirmed=true;
            projection=projected();
            if(editor && ready && early!==baseline){
              const local=early;
              early=baseline;
              edit(baseline,local);
            }
            emit();
            schedule();
          } else {
            confirmed=false;
            if(editor && online()) api.seed(id,uid).catch(error=>{
              if(fatal(error)){blocked=true;status();}
              else retryLater(subscribe);
            });
            else onState(baseline,null);
          }
        },error=>{
          confirmed=false;
          unsubscribe?.();
          unsubscribe=null;
          if(fatal(error))blocked=true;
          else retryLater(subscribe);
          status();
        });
      }catch(error){
        if(fatal(error)) blocked=true;
        else retryLater(subscribe);
        status();
      }
    }
    function reconnect() {
      confirmed=false;
      report('reconnect');
      clearTimeout(retry);
      clearTimeout(ackTimer);
      awaiting='';
      retry=null;
      if(online()&&!closed&&!blocked&&!unsubscribe) subscribe();
      status();
    }
    function edit(before,after) {
      if(closed||!editor||!ready||!projection) {
        early=after;
        if(ready&&!closed&&editor)persist();
        return;
      }
      const delta=model.changes(before,after,projection);
      const flags={startTime:'_manualStart',endTime:'_manualEnd',trt:'_manualTrt'};
      let values;
      for(const key of Object.keys(delta)){
        if(key==='layout')continue;
        const [kind,id,field]=model.pathOf(key);
        if(!['item','section'].includes(kind)||!flags[field])continue;
        const flag=model.fieldKey([kind,id,flags[field]]);
        if(Object.hasOwn(projection.fields,flag)||Object.hasOwn(delta,flag))continue;
        values ||= model.fields(after);
        if(Object.hasOwn(values,flag))delta[flag]={expected:'',value:values[flag]};
      }
      enqueue(delta);
    }
    function editFields(values){
      if(closed||!editor||!ready||!projection)return false;
      const delta={};
      for(const [key,value] of Object.entries(values)){
        const previous=projection.fields[key];
        if(!model.equal(previous?.value,value))delta[key]={value,expected:previous?.version??''};
      }
      enqueue(delta,true);
      return true;
    }
    function enqueue(delta,localized=false){
      if(!Object.keys(delta).length) return;
      const tail=queue.at(-1);
      if(tail && tail.id!==sealed && tail.sequence>saveThrough && tail.generation===projection.generation){
        const changes={...tail.changes};
        for(const [field,change] of Object.entries(delta)){
          const previous=tail.changes[field];
          const expected=previous?.expected??change.expected;
          // A field created and removed inside an unsent batch never existed on the Worker.
          if(change.deleted && previous && expected==='' && !Object.hasOwn(remote.fields,field))delete changes[field];
          else changes[field]={...change,expected};
        }
        queue[queue.length-1]={...tail,changes};
      }else {
        queue.push({id:crypto.randomUUID(),client,sequence:++sequence,generation:projection.generation,queuedAt:Date.now(),changes:delta});
      }
      const now=performance.now();
      burst=now-lastInput<200;
      lastInput=now;
      if(trace?.active&&!localized)reportBatch('queued',queue.at(-1));
      if(localized){
        if(projection===remote)projection={...projection,fields:{...projection.fields}};
        const id=queue.at(-1).id;
        for(const [key,change] of Object.entries(delta))projection.fields[key]={value:change.value,version:id};
        if(persistTimer===null)persistTimer=setTimeout(persist,32);
      }else{
        persist();
        projection=projected();
      }
      status();
      schedule();
    }
    const restored=editor?store.read(key).then(value=>{
      if(!value) return;
      ({queue,recoveries,sequence}=value);
      remote=value.cached||null;
      if(early===baseline&&value.early)early=value.early;
      // A reloaded first batch may already have reached the backend.
      sealed=queue[0]?.id||'';
    }).catch(()=>{storageFailed=true;}):Promise.resolve();
    restored.then(()=>{ready=true;if(!closed){emit();if(online())subscribe();}});
    globalThis.addEventListener?.('online',reconnect);
    globalThis.addEventListener?.('offline',reconnect);
    const persistOnHide=()=>{if(persistTimer!==null)persist();};
    globalThis.addEventListener?.('pagehide',persistOnHide);

    return {
      edit,editFields,
      pending:()=>queue.length,
      retries:()=>retries,
      revision:()=>remote&&{generation:remote.generation,revision:remote.revision},
      current:()=>projection?model.guide(projection):early,
      recovery:()=>structuredClone({program:early!==baseline?early:projection?model.guide(projection):baseline,queue,recoveries}),
      async save(){
        await restored;
        if(!confirmed||blocked||!online()) throw Error('Reconnect before saving');
        const target=sequence;
        saveThrough=Math.max(saveThrough,target);
        clearTimeout(timer);
        timer=null;
        const deadline=Date.now()+12000;
        while(queue.some(batch=>batch.sequence<=target)){
          if(Date.now()>deadline)throw Error('Still waiting for the live acknowledgment');
          if(blocked||!online()||!confirmed) throw Error('Live changes are still pending');
          if(busy||awaiting) await new Promise(resolve=>setTimeout(resolve,40));
          else {
            await flush();
            if(retry && queue.length) throw Error('Live changes are still pending');
          }
        }
        if(recoveries.some(batch=>batch.sequence<=target)) throw Error('Download conflicting edits before checkpointing');
        report('checkpointStart');
        const saved=await api.checkpoint(id,uid);
        report('checkpointSaved',{acknowledgedRevision:saved?._liveCheckpoint?.revision??null});
        return saved;
      },
      dismissConflict(){
        recoveries=[];
        persist();
        emit();
      },
      close(){
        persistOnHide();
        closed=true;
        unsubscribe?.();
        clearTimeout(timer);
        clearTimeout(retry);
        clearTimeout(ackTimer);
        globalThis.removeEventListener?.('online',reconnect);
        globalThis.removeEventListener?.('offline',reconnect);
        globalThis.removeEventListener?.('pagehide',persistOnHide);
      }
    };
  }

  root.SSGLiveClient={connect,storage};
})(globalThis);
