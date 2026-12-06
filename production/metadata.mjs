import {execFileSync} from 'node:child_process';
import {project} from './backup.mjs';

export async function capture({calls,request=fetch,authToken}){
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
      throw Error('Read-only configuration metadata request failed at '+endpoint+' with HTTP '+res.status);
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
  const auth=await get('Identity Toolkit project config','identitytoolkit.googleapis.com','/v2/projects/'+project+'/config?'+new URLSearchParams({
    fields:'name,authorizedDomains,signIn(allowDuplicateEmails,anonymous(enabled),email(enabled,passwordRequired)),mfa(state)'
  }));
  const google=await get('Identity Toolkit Google provider','identitytoolkit.googleapis.com','/v2/projects/'+project+
    '/defaultSupportedIdpConfigs/google.com?fields=enabled');
  // Retain only fields necessary for recovery, even if the server ignores its field mask.
  const identity={authorizedDomains:auth.authorizedDomains||[],googleEnabled:google.enabled===true,
    anonymousEnabled:auth.signIn?.anonymous?.enabled===true,emailEnabled:auth.signIn?.email?.enabled===true,
    passwordRequired:auth.signIn?.email?.passwordRequired===true,allowDuplicateEmails:auth.signIn?.allowDuplicateEmails===true,
    mfaState:auth.mfa?.state??null};
  const database=await get('Firestore database','firestore.googleapis.com',base);
  if(database.name!=='projects/'+project+'/databases/(default)')throw Error('Production database target mismatch');
  return {project,capturedAt:new Date().toISOString(),ruleRelease:release.name,ruleset:rules.name,rules:rules.source?.files,
    indexes,fields,identity,location:database.locationId};
}
