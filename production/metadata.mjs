import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {project} from './backup.mjs';

class MetadataHttpError extends Error {
  constructor(endpoint,status){
    super('Read-only configuration metadata request failed at '+endpoint+' with HTTP '+status);
    this.endpoint=endpoint;
    this.status=status;
  }
}

const authEndpoints=['Identity Toolkit project config','Identity Toolkit Google provider'];
const optionalBooleans=['anonymousEnabled','emailEnabled','passwordRequired','allowDuplicateEmails'];
const domain=/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;
function confirmedIdentity(settings,deniedEndpoint){
  if(settings?.project!==project||settings.ownerConfirmed!==true||typeof settings.googleEnabled!=='boolean'||
    !Array.isArray(settings.authorizedDomains)||!settings.authorizedDomains.every(value=>typeof value==='string'&&domain.test(value))||
    !optionalBooleans.every(key=>typeof settings[key]==='boolean'||settings[key]===null)||
    ![null,'DISABLED','ENABLED','MANDATORY'].includes(settings.mfaState)){
    throw Error('Incomplete or invalid owner-confirmed Firebase Auth settings');
  }
  return {source:'owner-confirmed-firebase-console',confirmedAt:new Date().toISOString(),deniedEndpoint,
    googleEnabled:settings.googleEnabled,authorizedDomains:[...new Set(settings.authorizedDomains.map(value=>value.toLowerCase()))],
    ...Object.fromEntries(optionalBooleans.map(key=>[key,settings[key]])),mfaState:settings.mfaState};
}

export async function confirmAuthInConsole(){
  if(!process.stdin.isTTY)throw Error('Resume in an interactive Cloud Shell to confirm Firebase Auth settings');
  console.log('Identity Toolkit denied access. Open Firebase Console > '+project+' > Authentication.');
  console.log('Use Sign-in method and Settings. Enter only the requested settings. Use unknown for optional settings you cannot see.');
  const terminal=createInterface({input:process.stdin,output:process.stdout});
  const ask=async prompt=>(await terminal.question(prompt)).trim();
  async function boolean(prompt,optional=false){
    const value=await ask(prompt+(optional?' [yes/no/unknown]: ':' [yes/no]: '));
    if(value==='yes')return true;
    if(value==='no')return false;
    if(optional&&value==='unknown')return null;
    throw Error('Invalid confirmation. Resume with an explicit listed answer.');
  }
  try{
    const confirmedProject=await ask('Project ID shown in Firebase Console: ');
    if(confirmedProject!==project)throw Error('Firebase Console project mismatch');
    const googleEnabled=await boolean('Is Google sign-in enabled?');
    const authorizedDomains=(await ask('Authorized Domains shown in Console (space or comma separated): ')).split(/[\s,]+/).filter(Boolean);
    const settings={project:confirmedProject,googleEnabled,authorizedDomains};
    for(const [key,prompt] of [
      ['anonymousEnabled','Is Anonymous sign-in enabled?'],['emailEnabled','Is Email/Password sign-in enabled?'],
      ['passwordRequired','Does email sign-in require a password?'],['allowDuplicateEmails','Are multiple accounts per email allowed?']
    ])settings[key]=await boolean(prompt,true);
    const mfa=await ask('MFA state [DISABLED/ENABLED/MANDATORY/unknown]: ');
    settings.mfaState=mfa==='unknown'?null:mfa;
    settings.ownerConfirmed=(await ask('Type CONFIRM to attest these values match this project in Firebase Console: '))==='CONFIRM';
    return settings;
  }finally{terminal.close();}
}

export async function capture({calls,request=fetch,authToken,confirmAuth}){
  let cached;
  async function get(endpoint,host,path){
    let refreshed=false;
    for(let attempt=0;attempt<3;attempt++){
      if(calls--<=0)throw Error('Metadata request budget exhausted at '+endpoint);
      cached ||= authToken?.(refreshed)||execFileSync('gcloud',['config','config-helper','--project='+project,'--format=json',
        ...(refreshed?['--force-auth-refresh']:[])],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000});
      const authorization=cached.trim().startsWith('{')?JSON.parse(cached).credential?.access_token:cached;
      if(!authorization)throw Error('Configuration read authorization unavailable');
      let res;
      try{
        res=await request('https://'+host+path,{redirect:'error',signal:AbortSignal.timeout(30000),
          headers:{Authorization:'Bearer '+authorization}});
      }catch{
        throw Error('Read-only configuration metadata connection failed at '+endpoint);
      }
      if(res.ok){
        try{return await res.json();}
        catch{throw Error('Invalid configuration metadata response at '+endpoint);}
      }
      await res.body?.cancel().catch(()=>{});
      if(res.status===401&&!refreshed){cached=null;refreshed=true;continue;}
      if([429,500,502,503,504].includes(res.status)&&attempt<2){
        const header=res.headers.get('Retry-After');
        const pause=header?(/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now()):0;
        if(pause>30000)throw Error('Metadata provider requested a longer pause at '+endpoint);
        await new Promise(resolve=>setTimeout(resolve,Math.max(pause||0,500*2**attempt)));
        continue;
      }
      throw new MetadataHttpError(endpoint,res.status);
    }
    throw Error('Metadata retry budget exhausted at '+endpoint);
  }
  async function pages(path,field,filter){
    const results=[], seenTokens=new Set();
    const endpoint='Firestore '+field;
    let cursor;
    do{
      // Match Firebase CLI's all-collection inventory request. Let Firestore
      // choose its page size and retain the filter when following page tokens.
      const query=new URLSearchParams();
      if(filter)query.set('filter',filter);
      if(cursor)query.set('pageToken',cursor);
      const page=await get(endpoint,'firestore.googleapis.com',path+(query.size?'?'+query:''));
      if(!page||typeof page!=='object'||Array.isArray(page)||
        (Object.hasOwn(page,field)&&!Array.isArray(page[field]))||
        (Object.hasOwn(page,'nextPageToken')&&typeof page.nextPageToken!=='string')){
        throw Error('Invalid configuration metadata response at '+endpoint);
      }
      for(const entry of page[field]??[])results.push(entry);
      cursor=page.nextPageToken;
      if(cursor&&seenTokens.has(cursor))throw Error('Metadata pagination stalled at '+endpoint);
      if(cursor)seenTokens.add(cursor);
    }while(cursor);
    return results;
  }
  const ruleHost='firebaserules.googleapis.com', base='/v1/projects/'+project+'/databases/(default)';
  const release=await get('Firebase Rules release',ruleHost,'/v1/projects/'+project+'/releases/cloud.firestore');
  if(!new RegExp('^projects/'+project+'/rulesets/[A-Za-z0-9_-]+$').test(release.rulesetName))
    throw Error('Production ruleset target mismatch');
  const rules=await get('Firebase Rules ruleset',ruleHost,'/v1/'+release.rulesetName);
  const indexes=await pages(base+'/collectionGroups/-/indexes','indexes');
  const fields=await pages(base+'/collectionGroups/-/fields','fields','indexConfig.usesAncestorConfig=false OR ttlConfig:*');
  let identity;
  try{
    const auth=await get('Identity Toolkit project config','identitytoolkit.googleapis.com','/v2/projects/'+project+'/config?'+new URLSearchParams({
      fields:'name,authorizedDomains,signIn(allowDuplicateEmails,anonymous(enabled),email(enabled,passwordRequired)),mfa(state)'
    }));
    const google=await get('Identity Toolkit Google provider','identitytoolkit.googleapis.com','/v2/projects/'+project+
      '/defaultSupportedIdpConfigs/google.com?fields=enabled');
    // Retain only fields necessary for recovery, even if the server ignores its field mask.
    identity={source:'identity-toolkit-api',authorizedDomains:auth.authorizedDomains||[],googleEnabled:google.enabled===true,
      anonymousEnabled:auth.signIn?.anonymous?.enabled===true,emailEnabled:auth.signIn?.email?.enabled===true,
      passwordRequired:auth.signIn?.email?.passwordRequired===true,allowDuplicateEmails:auth.signIn?.allowDuplicateEmails===true,
      mfaState:auth.mfa?.state??null};
  }catch(error){
    if(!(error instanceof MetadataHttpError)||error.status!==403||
      !authEndpoints.includes(error.endpoint)||!confirmAuth)throw error;
    identity=confirmedIdentity(await confirmAuth(),error.endpoint);
  }
  const database=await get('Firestore database','firestore.googleapis.com',base);
  if(database.name!=='projects/'+project+'/databases/(default)')throw Error('Production database target mismatch');
  return {project,capturedAt:new Date().toISOString(),ruleRelease:release.name,ruleset:rules.name,rules:rules.source?.files,
    indexes,fields,identity,location:database.locationId};
}
