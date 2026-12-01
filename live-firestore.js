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
    function collect(snapshot){
      const header=snapshot.docs.find(document=>document.id==='head')?.data();
      if(!header)return null;
      if(header.schema!==1)throw error('Unsupported live schema','failed-precondition');
      const fields={layout:header.layout};
      for(const document of snapshot.docs){
        if(document.id==='head')continue;
        const bucket=document.data();
        if(bucket.generation!==header.generation)continue;
        for(const [key,field] of Object.entries(bucket.fields)){
          if(!/^(?:[0-9a-f]{2}){3,750}$/.test(key)||!field||typeof field.version!=='string'){
            throw error('Unsupported live field format','failed-precondition');
          }
          Object.defineProperty(fields,key,{value:field,enumerable:true});
        }
      }
      const {layout,...state}=header;
      return {...state,fields};
    }
    function bucketKey(key){
      if(key==='layout')return 'head';
      const [kind,id]=SSGLiveModel.pathOf(key);
      if(kind==='program')return 'meta';
      let hash=2166136261;
      for(const char of kind+':'+id)hash=Math.imul(hash^char.charCodeAt(0),16777619);
      return 'b'+(hash>>>0)%64;
    }
    function group(entries){
      const buckets=new Map();
      for(const [key,value] of Object.entries(entries)){
        const name=bucketKey(key);
        if(name==='head')continue;
        if(!buckets.has(name))buckets.set(name,{});
        buckets.get(name)[key]=value;
      }
      return buckets;
    }
    async function seed(id,expected){
      const actor=user(expected);
      return db.runTransaction(async tx=>{
        const current=await tx.get(head(id));
        if(current.exists)return;
        const snapshot=await tx.get(saved(id));
        if(!snapshot.exists)throw error('Save the new program first','not-found');
        const {fields,...state}=SSGLiveModel.seed({...snapshot.data(),id});
        tx.set(head(id),{...state,actor,layout:fields.layout,updatedAt:stamp()});
        for(const [bucket,values] of group(fields)){
          tx.set(records(id).doc(bucket),{generation:state.generation,revision:0,actor,updatedAt:stamp(),fields:values});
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
      const actor=user(expected), buckets=group(batch.changes);
      let observed=-1;
      for(let attempt=0;attempt<4;attempt++){
        try{
          return await db.runTransaction(async tx=>{
            const snapshot=await tx.get(head(id));
            const header=snapshot.data();
            if(!header||header.schema!==1||header.generation!==batch.generation)return {conflict:'generation'};
            observed=header.revision;
            if((header.receipts[batch.client]||0)>=batch.sequence)return {committed:true};
            const loaded=await Promise.all([...buckets.keys()].map(name=>tx.get(records(id).doc(name))));
            const currentFields={layout:header.layout};
            for(const record of loaded)if(record.exists)Object.assign(currentFields,record.data().fields);
            const result=SSGLiveModel.apply({...header,fields:currentFields},batch,actor);
            if(result.conflict)return {conflict:result.conflict};
            const next=result.state;
            const values={revision:next.revision,actor,lastOperation:batch.id,updatedAt:stamp(),
              ['receipts.'+batch.client]:batch.sequence};
            if(batch.changes.layout)values.layout=next.fields.layout;
            tx.update(head(id),values);
            for(const [name,changed] of buckets){
              const fields=Object.fromEntries(Object.keys(changed).map(key=>[key,next.fields[key]]));
              const ref=records(id).doc(name);
              const metadata={generation:header.generation,revision:next.revision,actor,updatedAt:stamp()};
              if(loaded.some(document=>document.id===name&&document.exists)){
                const patch=Object.fromEntries(Object.entries(fields).map(([key,value])=>['fields.'+key,value]));
                tx.update(ref,{...metadata,...patch});
              }else tx.set(ref,{...metadata,fields});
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
        const guide=SSGLiveModel.guide(snapshot);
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
      const batch=db.batch();
      for(const name of ['head','meta',...Array.from({length:64},(_,index)=>'b'+index)]){
        batch.delete(records(id).doc(name));
      }
      return batch.commit();
    }
    return {seed,subscribe,commit,checkpoint,start,clock,cleanupOrphan};
  }
  root.SSGLiveFirestore={create};
})(globalThis);
