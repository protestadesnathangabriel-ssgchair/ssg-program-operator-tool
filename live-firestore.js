/* Firestore version 1 transport. Layout and record buckets share one atomic query view. */
((root) => {
  function create(db, auth, firebase) {
    const records=id=>db.collection('livePrograms').doc(id).collection('state');
    const head=id=>records(id).doc('head');
    const saved=id=>db.collection('guides').doc(id);
    const stamp=()=>firebase.firestore.FieldValue.serverTimestamp();
    const error=(message,code)=>Object.assign(Error(message),{code});
    function user(expected){
      const uid=auth.currentUser?.uid;
      if(!uid||auth.currentUser.isAnonymous)throw error('Sign in again','unauthenticated');
      if(expected&&uid!==expected)throw error('Account changed','permission-denied');
      return uid;
    }
    const codec=SSGLiveSchema;
    function collect(snapshot){
      const header=snapshot.docs.find(document=>document.id==='head')?.data();
      if(!header)return null;
      if(header.schema!==2)throw error('Unsupported live schema','failed-precondition');
      const fields={layout:{...header.layout,value:codec.unpack(header.layout.value)}};
      for(const document of snapshot.docs){
        if(document.id==='head')continue;
        const record=document.data();
        if(record.generation===header.generation)codec.append(fields,record);
      }
      const {layout,...state}=header;
      return {...state,fields};
    }
    async function seed(id,expected){
      const actor=user(expected);
      return db.runTransaction(async tx=>{
        const current=await tx.get(head(id));
        if(current.exists)return;
        const snapshot=await tx.get(saved(id));
        if(!snapshot.exists)throw error('Save the new program first','not-found');
        const {fields,...state}=SSGLiveModel.seed({...snapshot.data(),id,type:snapshot.data().type||'PROGRAM_FLOW'});
        tx.set(head(id),{...state,schema:2,actor,layout:{...fields.layout,value:codec.pack(fields.layout.value)},updatedAt:stamp()});
        for(const [path,record] of codec.group(fields)){
          tx.set(records(id).doc(path),{...record,generation:state.generation,revision:0,actor,updatedAt:stamp()});
        }
      });
    }
    function subscribe(id,next,networkError){
      return records(id).onSnapshot({includeMetadataChanges:true},snapshot=>{
        try{next(collect(snapshot),!snapshot.metadata.fromCache&&!snapshot.metadata.hasPendingWrites);}
        catch(cause){networkError(cause);}
      },networkError);
    }
    async function commit(id,batch,expected){
      const actor=user(expected), buckets=codec.group(batch.changes);
      let observed=-1;
      for(let attempt=0;attempt<4;attempt++){
        try{
          return await db.runTransaction(async tx=>{
            const snapshot=await tx.get(head(id));
            const header=snapshot.data();
            if(!header||header.schema!==2||header.generation!==batch.generation)return {conflict:'generation'};
            observed=header.revision;
            if((header.receipts[batch.client]||0)>=batch.sequence)return {committed:true};
            const loaded=await Promise.all([...buckets.keys()].map(name=>tx.get(records(id).doc(name))));
            const currentFields={layout:{...header.layout,value:codec.unpack(header.layout.value)}};
            for(const record of loaded)if(record.exists)codec.append(currentFields,record.data());
            const result=SSGLiveModel.apply({...header,fields:currentFields},batch,actor);
            if(result.conflict)return {conflict:result.conflict};
            const next=result.state;
            const values={revision:next.revision,actor,lastOperation:batch.id,updatedAt:stamp(),
              client:batch.client,sequence:batch.sequence,target:buckets.keys().next().value||'head',['receipts.'+batch.client]:batch.sequence};
            if(batch.changes.layout)values.layout={...next.fields.layout,value:codec.pack(next.fields.layout.value)};
            tx.update(head(id),values);
            for(const [name,changed] of codec.group(Object.fromEntries(Object.keys(batch.changes)
              .map(key=>[key,next.fields[key]])))){
              const {fields,...identity}=changed;
              const ref=records(id).doc(name);
              const metadata={generation:header.generation,revision:next.revision,actor,updatedAt:stamp()};
              if(loaded.some(document=>document.id===name&&document.exists)){
                const patch=Object.fromEntries(Object.entries(fields).map(([key,value])=>['fields.'+key,value]));
                tx.update(ref,{...metadata,...patch});
              }else tx.set(ref,{...identity,...metadata,fields});
            }
            return {committed:true};
          });
        }catch(cause){
          // Under contention the rules can see the newer revision before the SDK reports ABORTED.
          if(cause.code!=='permission-denied'||attempt===3)throw cause;
          const access=await db.collection('users').doc(actor).get({source:'server'});
          if(!['officer','admin'].includes(access.data()?.role))throw cause;
          const actual=await head(id).get({source:'server'});
          if(actual.data()?.revision<=observed||!actual.exists)throw cause;
        }
      }
    }
    async function checkpoint(id,expected){
      const actor=user(expected);
      const snapshot=collect(await records(id).get({source:'server'}));
      if(!snapshot)throw error('Program has no live session','not-found');
      return db.runTransaction(async tx=>{
        const [header,permanent]=await Promise.all([tx.get(head(id)),tx.get(saved(id))]);
        if(!permanent.exists||header.data()?.revision!==snapshot.revision||header.data()?.generation!==snapshot.generation){
          throw error('Live state advanced. Save again to checkpoint the latest revision.','aborted');
        }
        const guide=SSGLiveModel.guide(snapshot,permanent.data());
        delete guide.programStartedAt;
        guide.createdAt=permanent.data().createdAt||new Date().toISOString();
        guide.updatedAt=new Date().toISOString();
        guide._liveCheckpoint={generation:snapshot.generation,revision:snapshot.revision,savedAt:stamp(),actor};
        tx.set(saved(id),guide);
        return guide;
      });
    }
    async function start(id){
      const actor=user();
      await seed(id,actor);
      try{
        await db.runTransaction(async tx=>{
          const snapshot=await tx.get(head(id));
          if(!snapshot.exists)throw error('Program has no live session','not-found');
          if(snapshot.data().startedAt)return;
          tx.update(head(id),{startedAt:stamp(),updatedAt:stamp(),actor,revision:snapshot.data().revision+1,lastOperation:'start'});
        });
      }catch(cause){
        if(cause.code!=='permission-denied'||!(await head(id).get({source:'server'})).data()?.startedAt)throw cause;
      }
    }
    async function clock(){
      const uid=user(), ref=db.collection('liveClocks').doc(uid);
      const before=Date.now(), monotonic=performance.now();
      await ref.set({at:stamp()});
      const snapshot=await ref.get({source:'server'});
      return SSGLiveClock.estimateOffset(snapshot.data().at.toMillis(),before,performance.now()-monotonic);
    }
    async function cleanupOrphan(id){
      user();
      const permanent=await saved(id).get({source:'server'});
      if(permanent.exists)throw error('The saved program still exists','failed-precondition');
      const snapshot=await records(id).get({source:'server'});
      for(let start=0;start<snapshot.docs.length;start+=400){
        const batch=db.batch();
        for(const document of snapshot.docs.slice(start,start+400))batch.delete(document.ref);
        await batch.commit();
      }
    }
    return {seed,subscribe,commit,checkpoint,start,clock,cleanupOrphan};
  }
  root.SSGLiveFirestore={create};
})(globalThis);
