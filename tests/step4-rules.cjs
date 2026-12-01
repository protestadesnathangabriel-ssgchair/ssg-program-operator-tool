const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {initializeTestEnvironment,assertFails:rejectRequest,assertSucceeds:allowRequest}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch}=require('firebase/firestore');
require('../live-model.js');
require('../live-schema.js');

let denied=0, accepted=0;
const assertFails=async operation=>{await rejectRequest(operation);denied++;};
const assertSucceeds=async operation=>{await allowRequest(operation);accepted++;};

(async()=>{
  const env=await initializeTestEnvironment({projectId:'demo-ssg-step4',firestore:{
    host:'127.0.0.1',port:8187,rules:readFileSync('firestore.step4.rules','utf8')
  }});
  const id='rules-'+crypto.randomUUID();
  const program={id,title:'Rules test',type:'PROGRAM_SEQUENCE',sections:[{id:'s1',items:[{id:'item1',notes:'Seed'}]}]};
  const officer='officer-'+id, viewer='viewer-'+id, admin='admin-'+id;
  try{
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      await setDoc(doc(db,'users',officer),{role:'officer'});
      await setDoc(doc(db,'users',admin),{role:'admin'});
      await setDoc(doc(db,'guides',id),program);
    });
    const editor=env.authenticatedContext(officer).firestore();
    const reader=env.authenticatedContext(viewer).firestore();
    const administrator=env.authenticatedContext(admin).firestore();
    const publicDb=env.unauthenticatedContext().firestore();
    const editorDoc=doc(editor,'livePrograms',id,'state','head'), readerDoc=doc(reader,'livePrograms',id,'state','head');
    const {fields,...header}=SSGLiveModel.seed(program);
    const seed={...header,schema:2,layout:{...fields.layout,value:SSGLiveSchema.pack(fields.layout.value)},actor:officer,updatedAt:serverTimestamp()};
    const item=doc(editor,'livePrograms',id,'state','i_item1');
    const records=SSGLiveSchema.group(fields);
    const itemSeed={...records.get('i_item1'),generation:seed.generation,revision:0,actor:officer,updatedAt:serverTimestamp()};
    await assertFails(setDoc(readerDoc,{...seed,actor:viewer}));
    const initialize=writeBatch(editor);
    initialize.set(editorDoc,seed);
    for(const [name,record] of records)initialize.set(doc(editor,'livePrograms',id,'state',name),
      {...record,generation:seed.generation,revision:0,actor:officer,updatedAt:serverTimestamp()});
    await assertSucceeds(initialize.commit());
    const client=officer+':'+crypto.randomUUID();
    function mutation(field, value, options={}){
      const batch=writeBatch(editor), op=crypto.randomUUID();
      batch.update(editorDoc,{lastOperation:op,actor:officer,updatedAt:serverTimestamp(),revision:1,client,sequence:1,target:'i_item1',
        receipts:{[client]:1},...(typeof options.header==='function'?options.header(op):options.header)});
      batch.set(item,{...itemSeed,revision:1,fields:{...itemSeed.fields,[field]:{value,version:op}},...options.item});
      if(options.hosts){
        batch.update(doc(editor,'livePrograms',id,'state','meta'),{
          'fields.hosts':{value:options.hosts,version:op},generation:seed.generation,revision:1,
          actor:officer,updatedAt:serverTimestamp()
        });
      }
      return batch.commit();
    }
    await assertFails(mutation('unknown','No'));
    await assertFails(mutation('role','admin'));
    await assertFails(mutation('notes',42));
    await assertFails(mutation('notes','x'.repeat(32001)));
    await assertFails(mutation('notes','No',{item:{id:'different'}}));
    await assertFails(mutation('notes','No',{item:{generation:crypto.randomUUID()}}));
    await assertFails(mutation('notes','No',{header:{receipts:{[client]:'1'}}}));
    await assertFails(mutation('notes','No',{header:{receipts:{[client]:1,unknown:9}}}));
    await assertFails(mutation('notes','No',{header:op=>({layout:{version:op,value:{legacy:false,order:'I:item1;I:item1;'}}})}));
    await assertFails(mutation('notes','No',{header:op=>({layout:{version:op,value:{legacy:false,order:'S:s1;I:item1;'}}})}));
    await assertFails(mutation('notes','No',{hosts:[{name:'Injected',color:'#FFFFFF',role:'admin'}]}));
    await assertFails(mutation('notes','No',{hosts:[{name:'Invalid color',color:'blue'}]}));
    await assertFails(mutation('notes','No',{hosts:Array.from({length:17},()=>({name:'Host',color:'#123456'}))}));
    const forgedClient=viewer+':'+crypto.randomUUID();
    await assertFails(mutation('notes','No',{header:{client:forgedClient,receipts:{[forgedClient]:1}}}));
    await assertFails(setDoc(doc(editor,'livePrograms','other-'+id,'state','i_item1'),itemSeed));
    await assertFails(deleteDoc(item));
    await assertFails(mutation('notes','No',{header:{target:'i_unrelated'}}));
    await assertFails(mutation('notes','No',{header:{programId:'different'}}));
    await assertFails(updateDoc(doc(reader,'livePrograms',id,'state','i_item1'),{'fields.notes.value':'Unauthorized'}));
    await assertSucceeds(mutation('notes','Allowed',{hosts:[{name:'Host',color:'#ABCDEF'}]}));
    await assertSucceeds(getDoc(editorDoc));
    await assertFails(setDoc(doc(editor,'livePrograms',id,'state','b1'),{
      generation:seed.generation,revision:0,actor:officer,updatedAt:serverTimestamp(),fields:{rogue:'Write without header'}
    }));
    await assertFails(getDoc(readerDoc));
    await assertFails(getDoc(doc(publicDb,'livePrograms',id,'state','head')));
    await assertFails(updateDoc(readerDoc,{actor:viewer,revision:1,startedAt:serverTimestamp(),updatedAt:serverTimestamp(),lastOperation:'start'}));
    await assertFails(updateDoc(editorDoc,{actor:viewer,revision:1,updatedAt:serverTimestamp(),lastOperation:crypto.randomUUID()}));
    await assertFails(updateDoc(editorDoc,{generation:crypto.randomUUID(),revision:1,updatedAt:serverTimestamp(),lastOperation:crypto.randomUUID()}));
    await assertFails(updateDoc(editorDoc,{revision:3,updatedAt:serverTimestamp(),lastOperation:crypto.randomUUID()}));
    await assertFails(updateDoc(editorDoc,{revision:1,startedAt:new Date(),updatedAt:serverTimestamp(),lastOperation:'start'}));
    await assertSucceeds(updateDoc(editorDoc,{revision:2,startedAt:serverTimestamp(),updatedAt:serverTimestamp(),lastOperation:'start'}));
    await assertFails(updateDoc(editorDoc,{revision:3,startedAt:serverTimestamp(),updatedAt:serverTimestamp(),lastOperation:'start'}));
    await assertFails(setDoc(doc(reader,'users',viewer),{role:'officer',approvedBy:viewer}));
    await assertFails(updateDoc(doc(editor,'guides',id),{title:'Legacy overwrite'}));
    await assertFails(updateDoc(doc(editor,'guides',id),{type:'PROGRAM_FLOW',_liveCheckpoint:{generation:seed.generation,revision:2,savedAt:serverTimestamp(),actor:officer}}));
    await assertSucceeds(updateDoc(doc(editor,'guides',id),{title:'Checkpoint',_liveCheckpoint:{generation:seed.generation,revision:2,savedAt:serverTimestamp(),actor:officer}}));
    await assertFails(setDoc(doc(reader,'operatorSessions',officer),{uid:officer,online:true}));
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      await setDoc(doc(db,'users',officer),{role:'viewer'});
    });
    await assertFails(getDoc(editorDoc));
    await assertFails(updateDoc(editorDoc,{revision:2,updatedAt:serverTimestamp(),lastOperation:crypto.randomUUID()}));
    const adminHead=doc(administrator,'livePrograms',id,'state','head');
    await assertFails(deleteDoc(adminHead));
    await assertSucceeds(deleteDoc(doc(administrator,'guides',id)));
    await assertSucceeds(deleteDoc(adminHead));
    console.log(`PASS Firestore candidate rules: ${accepted} allowed requests and ${denied} rejected requests`);
  }finally{await env.cleanup();}
})().catch(error=>{console.error(error);process.exitCode=1;});
