const encoder = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const decode = value => Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')), character=>character.charCodeAt(0));
const json = value => JSON.parse(new TextDecoder().decode(decode(value)));
const signingKeys='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const oauthEndpoint='https://oauth2.googleapis.com/token';
const keyCache = new Map();
let keyExpiry=0, lastKeyFetch=0, keyFetch;
let credentials;
export const fault=(status,message)=>Object.assign(Error(message),{status});
export const local=env=>env.ENVIRONMENT==='local'&&env.FIREBASE_PROJECT==='demo-ssg-step4';

async function importSigningKey(kid,fetcher=fetch){
  const now=Date.now();
  if(now>=keyExpiry||(!keyCache.has(kid)&&now-lastKeyFetch>60000)){
    if(!keyFetch)keyFetch=(async()=>{
      lastKeyFetch=now;
      const result=await fetcher(signingKeys);
      if(!result.ok)throw fault(503,'Firebase signing keys unavailable');
      const maxAge=Number(/max-age=(\d+)/.exec(result.headers.get('Cache-Control')||'')?.[1]||300);
      const keys=(await result.json()).keys;
      const imported=await Promise.all(keys.map(async key=>[key.kid,
        await crypto.subtle.importKey('jwk',key,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify'])]));
      keyCache.clear();
      for(const [id,key] of imported)keyCache.set(id,key);
      keyExpiry=Date.now()+Math.min(maxAge,21600)*1000;
    })().finally(()=>{keyFetch=null;});
    await keyFetch;
  }
  if(!keyCache.has(kid))throw fault(401,'Unknown token signing key');
  return keyCache.get(kid);
}

export async function verifyIdToken(token,env,{resolveKey=importSigningKey,now=Date.now()}={}){
  if(typeof token!=='string'||token.length>8192||!token.match(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/))throw fault(401,'ID token required');
  const parts=token.split('.');
  let header,claims;
  try{header=json(parts[0]);claims=json(parts[1]);}catch{throw fault(401,'Malformed ID token');}
  const seconds=Math.floor(now/1000);
  if(!env.FIREBASE_PROJECT||claims.iss!=='https://securetoken.google.com/'+env.FIREBASE_PROJECT||
    claims.aud!==env.FIREBASE_PROJECT||typeof claims.sub!=='string'||!claims.sub||claims.sub.length>128||
    !Number.isSafeInteger(claims.exp)||claims.exp<=seconds||!Number.isSafeInteger(claims.iat)||claims.iat>seconds+30||claims.iat>=claims.exp||
    !Number.isSafeInteger(claims.auth_time)||claims.auth_time>seconds+30||claims.auth_time>claims.iat+30||
    (!local(env)&&claims.firebase?.sign_in_provider!=='google.com')){
    throw fault(401,'Invalid Firebase identity');
  }
  if(local(env)&&header.alg==='none'&&parts[2]==='')return claims;
  if(header.alg!=='RS256'||typeof header.kid!=='string'||!header.kid||!parts[2])throw fault(401,'Unsupported token signature');
  let signature;
  try{signature=decode(parts[2]);}catch{throw fault(401,'Malformed Firebase signature');}
  const key=await resolveKey(header.kid);
  const valid=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,encoder.encode(parts[0]+'.'+parts[1]));
  if(!valid)throw fault(401,'Invalid Firebase signature');
  return claims;
}

export async function accountStatus(token,claims,env){
  const origin=local(env)?'http://127.0.0.1:9199/identitytoolkit.googleapis.com':'https://identitytoolkit.googleapis.com';
  if(!env.FIREBASE_WEB_API_KEY)throw fault(503,'Firebase identity configuration missing');
  const result=await fetch(origin+'/v1/accounts:lookup?key='+encodeURIComponent(env.FIREBASE_WEB_API_KEY),{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})
  });
  if(result.status>=500||result.status===429)throw fault(503,'Firebase account check unavailable');
  if(!result.ok)throw fault(401,'Firebase account no longer authorized');
  const account=(await result.json()).users?.find(user=>user.localId===claims.sub);
  if(!account||account.disabled||Number(account.validSince||0)>claims.auth_time)throw fault(401,'Firebase account no longer authorized');
}

export async function serviceToken(env){
  if(local(env))return 'owner';
  if(env.ENVIRONMENT==='staging'&&!env.FIREBASE_SERVICE_EMAIL?.endsWith('@'+env.FIREBASE_PROJECT+'.iam.gserviceaccount.com'))
    throw fault(503,'Staging checkpoint identity is invalid');
  if(!env.FIREBASE_SERVICE_EMAIL||!env.FIREBASE_SERVICE_PRIVATE_KEY)throw fault(503,'Checkpoint credentials missing');
  if(credentials?.email===env.FIREBASE_SERVICE_EMAIL&&credentials.expires>Date.now()+60000)return credentials.token;
  const keyText=env.FIREBASE_SERVICE_PRIVATE_KEY.replace(/-----[^-]+-----|\s/g,'');
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(keyText),ch=>ch.charCodeAt(0)),
    {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const now=Math.floor(Date.now()/1000);
  const assertion=[{alg:'RS256',typ:'JWT'},{iss:env.FIREBASE_SERVICE_EMAIL,scope:'https://www.googleapis.com/auth/datastore',
    aud:oauthEndpoint,iat:now,exp:now+3600}].map(part=>b64(encoder.encode(JSON.stringify(part)))).join('.');
  const signature=b64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,encoder.encode(assertion))));
  const response=await fetch(oauthEndpoint,{method:'POST',body:new URLSearchParams({
    grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:assertion+'.'+signature
  })});
  if(!response.ok)throw fault(503,'Checkpoint credentials unavailable');
  const data=await response.json();
  credentials={email:env.FIREBASE_SERVICE_EMAIL,token:data.access_token,expires:Date.now()+data.expires_in*1000};
  return credentials.token;
}
