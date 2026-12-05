import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';

export const collections = ['mediaLibrary', 'songLibrary', 'lyricsLibrary'];
export const productionProject = 'ssg-program-operator-tool';
export const stagingProject = 'ssg-operate-v2-staging';
const demo = {source: 'demo-ssg-library-source', destination: 'demo-ssg-library-dest'};

export function validateProject(project, role, local) {
  if(!['source','destination'].includes(role))throw Error('Expected source or destination role');
  const required = local ? demo[role] : role === 'source' ? productionProject : stagingProject;
  if (!required || project !== required) throw Error('Use the explicit allowlisted '+role+' project '+required);
}

export function validateKey(key) {
  const [collection, id, extra] = typeof key==='string'?key.split('/'):[];
  if (!collections.includes(collection)||!id||extra!==undefined||id==='.'||id==='..'||Buffer.byteLength(id)>1500)
    throw Error('Invalid library document key');
  return [collection,id];
}

function normalized(value) {
  if(Array.isArray(value))return value.map(normalized);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,normalized(value[key])]));
  return value;
}
// Firestore's integerValue is a decimal string. Keep signed zero when encoding a doubleValue.
function json(value) {
  if(Object.is(value,-0))return '-0';
  if(Array.isArray(value))return '['+value.map(json).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.entries(value).map(([key,entry])=>JSON.stringify(key)+':'+json(entry)).join(',')+'}';
  return JSON.stringify(value);
}
export const digest = value => createHash('sha256').update(json(normalized(value))).digest('hex');
export const fingerprint = document => digest(document.fields||{});

export class Quota {
  constructor(reads,writes) { this.reads=reads;this.writes=writes; }
  read(count) {
    if(count>this.reads)throw Error('Read budget exhausted. Resume with a fresh inventory or the existing journal after checking usage.');
    this.reads-=count;
  }
  write(count) {
    if(count>this.writes)throw Error('Write or delete budget exhausted. Check usage before resuming.');
    this.writes-=count;
  }
}

function googleCredentials(project,force) {
  try {
    const {credential}=JSON.parse(execFileSync('gcloud',['config','config-helper',
      '--format=json','--project='+project,...(force?['--force-auth-refresh']:[])],{
      encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000
    }));
    if(typeof credential?.access_token!=='string'||!credential.access_token.trim())throw Error();
    return {token:credential.access_token,expires:Date.parse(credential.token_expiry)};
  } catch { throw Error('Cloud Shell could not obtain authorized Google credentials for '+project); }
}

export function firestore(project, role, {local=false,quota,delay=250,transport=fetch,
  credentials=googleCredentials,wait=pause,now=Date.now}={}) {
  validateProject(project,role,local);
  const prefix='projects/'+project+'/databases/(default)/documents';
  const base=(local?'http://127.0.0.1:8187':'https://firestore.googleapis.com')+'/v1/'+prefix;
  let cached;
  function token(force) {
    if(local)return 'owner';
    if(force||!cached||now()>=cached.refreshAt){
      const auth=credentials(project,force);
      const refreshAt=Number.isFinite(auth.expires)?auth.expires-60000:Infinity;
      cached={token:auth.token,refreshAt:Math.min(refreshAt,now()+240000)};
    }
    return cached.token;
  }

  // Only authenticated reads can be replayed after an ambiguous transport failure.
  // An explicit 401 rejects the request at authentication and can be retried once.
  async function request(path,body,{readCost=0}={}) {
    const mutation=path===':commit';
    let refreshed=false,force=false,transient=0;
    for(;;){
      await wait(delay);
      const authorization=token(force);
      force=false;
      if(!mutation)quota.read(readCost);
      let response;
      try{
        response=await transport(base+path,{
          method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(30000),
          headers:{Authorization:'Bearer '+authorization,...(body?{'Content-Type':'application/json'}:{})},
          ...(body?{body:json(body)}:{})
        });
        if(response.ok)return await response.json();
      }catch{
        if(mutation)throw Error('Firestore commit receipt uncertain for '+role+'. Preserve the existing journal before resuming.');
        if(transient>=2)throw Error('Firestore read connection failed for '+role+'. Resume using the existing journal.');
        await wait(500*2**transient++);
        continue;
      }
      if(response.status===404&&!body)return null;
      await response.body?.cancel().catch(()=>{});
      if(response.status===401&&!local&&!refreshed){
        refreshed=true;
        force=true;
        continue;
      }
      if(!mutation&&[408,429,500,502,503,504].includes(response.status)&&transient<2){
        const retryAfter=response.headers.get('retry-after');
        const requested=retryAfter&&(/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-now());
        if(requested>30000)throw Error('Firestore requested a longer pause. Resume after its Retry-After interval.');
        await wait(Math.max(requested||0,500*2**transient++));
        continue;
      }
      throw Error('Firestore HTTP '+response.status+' for '+role+
        (response.status===401?' after authentication attempts. Check the active Cloud Shell account.':
          mutation&&response.status>=500?'. Commit outcome may be uncertain. Preserve the existing journal.':''));
    }
  }
  const name=key=>{validateKey(key);return prefix+'/'+key;};
  return {
    async get(key) {
      return request('/'+validateKey(key).map(encodeURIComponent).join('/'),undefined,{readCost:1});
    },
    async *list(collection,size,{includeFields=false}={}) {
      if(!collections.includes(collection))throw Error('Invalid collection');
      let cursor;
      for(;;) {
        const limit=Math.min(size,quota.reads);
        if(!limit)quota.read(1);
        const entries=await request(':runQuery',{structuredQuery:{
          from:[{collectionId:collection}],orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],limit,
          ...(cursor?{startAt:{values:[{referenceValue:cursor}],before:false}}:{})
        }},{readCost:limit});
        const docs=entries.flatMap(entry=>entry.document?[entry.document]:[]);
        quota.reads+=limit-Math.max(1,docs.length);
        for(const doc of docs){
          if(!doc.name.startsWith(prefix+'/'+collection+'/'))throw Error('Unexpected document returned from query');
          const key=doc.name.slice(prefix.length+1);
          validateKey(key);
          yield {key,hash:fingerprint(doc),...(includeFields?{fields:doc.fields||{}}:{})};
        }
        if(docs.length<limit)return;
        const next=docs.at(-1).name;
        if(next===cursor)throw Error('Pagination did not advance');
        cursor=next;
      }
    },
    async create(rows) {
      if(role!=='destination')throw Error('Source is read-only');
      quota.write(rows.length);
      return request(':commit',{writes:rows.map(({key,document})=>({
        update:{name:name(key),fields:document.fields||{}},currentDocument:{exists:false}
      }))});
    },
    async remove(rows) {
      if(role!=='destination')throw Error('Source is read-only');
      quota.write(rows.length);
      return request(':commit',{writes:rows.map(({key,updateTime})=>({delete:name(key),currentDocument:{updateTime}}))});
    }
  };
}
