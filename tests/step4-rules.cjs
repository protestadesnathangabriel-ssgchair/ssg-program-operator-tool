const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp}=require('firebase/firestore');
require('../live-model.js');

(async()=>{
  const env=await initializeTestEnvironment({projectId:'demo-ssg-step4',firestore:{
    host:'127.0.0.1',port:8187,rules:readFileSync('firestore.step4.rules','utf8')
  }});
  const id='rules-'+crypto.randomUUID();
  const program={id,title:'Rules test',type:'PROGRAM_SEQUENCE',sections:[]};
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
    const seed={...header,layout:fields.layout,actor:officer,updatedAt:serverTimestamp()};
    await assertFails(setDoc(readerDoc,{...seed,actor:viewer}));
    await assertSucceeds(setDoc(editorDoc,seed));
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
    await assertSucceeds(updateDoc(editorDoc,{revision:1,startedAt:serverTimestamp(),updatedAt:serverTimestamp(),lastOperation:'start'}));
    await assertFails(updateDoc(editorDoc,{revision:2,startedAt:serverTimestamp(),updatedAt:serverTimestamp(),lastOperation:'start'}));
    await assertFails(setDoc(doc(reader,'users',viewer),{role:'officer',approvedBy:viewer}));
    await assertFails(updateDoc(doc(editor,'guides',id),{title:'Legacy overwrite'}));
    await assertSucceeds(updateDoc(doc(editor,'guides',id),{title:'Checkpoint',_liveCheckpoint:{generation:seed.generation,revision:1,savedAt:serverTimestamp(),actor:officer}}));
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
    console.log('PASS Firestore rules authorization, immutable generation, revisions, timer, and checkpoint');
  }finally{await env.cleanup();}
})().catch(error=>{console.error(error);process.exitCode=1;});
