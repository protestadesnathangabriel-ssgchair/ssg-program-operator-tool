// Run only in the isolated staging browser. Credentials stay in this tab's memory.
(async()=>{
  const project=firebase.app().options.projectId;
  if(!/^ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?$/.test(project)||
    !/^https:\/\/ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?\.web\.app$/.test(location.origin)||
    !/^https:\/\/ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?\.[a-z0-9-]+\.workers\.dev\/$/.test(window.SSG_LIVE_URL))
    throw Error('Staging app required');
  const user=firebase.auth().currentUser;
  if(!user)throw Error('Sign in on staging first');
  const token=await user.getIdToken(true);
  const decode=value=>JSON.parse(atob(value.replaceAll('-','+').replaceAll('_','/')));
  const encode=value=>btoa(JSON.stringify(value)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  const [header,payload,signature]=token.split('.');
  const claims=decode(payload);
  if(claims.iss!=='https://securetoken.google.com/'+project||claims.aud!==project||claims.firebase?.sign_in_provider!=='google.com')
    throw Error('Expected an actual Google sign-in token issued to staging');
  const check=async(label,bearer,expected,id='stage-sequence',action='access',method='GET')=>{
    const response=await fetch(new URL('programs/'+id+'/'+action,window.SSG_LIVE_URL),{
      method,redirect:'error',headers:{Authorization:'Bearer '+bearer}
    });
    if(response.status!==expected)throw Error(label+' FAIL HTTP '+response.status);
    console.log('PASS '+label);
  };
  const ownRole=(await firebase.firestore().collection('users').doc(user.uid).get()).data()?.role;
  const approved=['admin','officer'].includes(ownRole);
  await check('Actual Firebase Google token on shared Flow',token,200,'stage-flow');
  await check('Sequence role policy',token,approved?200:403);
  await check('Forged signature',header+'.'+payload+'.'+(signature[0]==='A'?'B':'A')+signature.slice(1),401);
  await check('Altered issuer',header+'.'+encode({...claims,iss:'https://securetoken.google.com/invalid'})+'.'+signature,401);
  await check('Altered audience',header+'.'+encode({...claims,aud:'invalid'})+'.'+signature,401);
  if(!approved)await check('Viewer checkpoint denied',token,403,'stage-flow','checkpoint','POST');
  let expired=token;
  window.ssgStagingExpiryCheck=async()=>{
    if(!expired)throw Error('Probe already used');
    if(Date.now()/1000<=claims.exp){console.log('BLOCKED until the captured token expires');return;}
    await check('Actually expired Firebase token',expired,401,'stage-flow');
    expired=null;
    delete window.ssgStagingExpiryCheck;
  };
  console.log('PASS Google identity verification and role checks. Keep this tab open to run ssgStagingExpiryCheck() after the token expires.');
})();
