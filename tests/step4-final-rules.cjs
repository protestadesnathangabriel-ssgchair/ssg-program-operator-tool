const {readFileSync}=require('node:fs');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {collection,query,where,getDocs,doc,setDoc,updateDoc,getDoc,deleteDoc}=require('firebase/firestore');

(async()=>{
  const env=await initializeTestEnvironment({projectId:'demo-ssg-step4',firestore:{
    host:'127.0.0.1',port:8187,rules:readFileSync('firestore.step4.rules','utf8')
  }});
  const id='hybrid-rules-'+crypto.randomUUID(), uid='officer-'+id;
  try{
    await env.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),'users',uid),{role:'officer'}));
    const officer=env.authenticatedContext(uid).firestore();
    const viewer=env.authenticatedContext('viewer-'+id).firestore();
    const publicAuth=env.unauthenticatedContext().firestore();
    const ref=doc(officer,'guides',id);
    const guide={id,type:'PROGRAM_SEQUENCE',title:'Fixture'};
    await assertSucceeds(setDoc(ref,guide));
    const flowId=id+'-flow';
    await assertSucceeds(setDoc(doc(officer,'guides',flowId),{id:flowId,type:'PROGRAM_FLOW',title:'Shared Flow'}));
    await assertSucceeds(getDoc(doc(publicAuth,'guides',flowId)));
    await assertSucceeds(getDoc(ref));
    await assertSucceeds(getDocs(query(collection(viewer,'guides'),where('type','==','PROGRAM_FLOW'))));
    await assertFails(getDoc(doc(viewer,'guides',id)));
    await assertFails(getDoc(doc(publicAuth,'guides',id)));
    await assertFails(getDocs(collection(viewer,'guides')));
    await assertFails(setDoc(doc(viewer,'guides',id+'-viewer'),{...guide,id:id+'-viewer'}));
    await assertFails(setDoc(doc(officer,'guides',id+'-marker'),{...guide,id:id+'-marker',_liveCheckpoint:{revision:0}}));
    await assertFails(updateDoc(ref,{title:'Client overwrite'}));
    await assertFails(updateDoc(ref,{_liveCheckpoint:{generation:crypto.randomUUID(),revision:100}}));
    await assertFails(deleteDoc(ref));
    await assertFails(setDoc(doc(officer,'livePrograms',id,'state','head'),{revision:1}));
    await assertFails(getDoc(doc(publicAuth,'livePrograms',id,'state','head')));
    await assertFails(setDoc(doc(viewer,'users','viewer-'+id),{role:'officer'}));
    console.log('PASS Firestore hybrid candidate: 5 allowed requests, 11 rejected requests');
  }finally{await env.cleanup();}
})().catch(error=>{console.error(error);process.exitCode=1;});
