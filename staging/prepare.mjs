import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const fail=message=>{throw Error(message);};
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const production='ssg-program-operator-tool';
const stagingName=/^ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?$/;
export const uiRevisionBranch='ssg-operate-v2-ui-revision-01';
const uiRevisionBase='5822fcef45926983edc31f898032b711b006a52e';
export const secretNames=['FIREBASE_SERVICE_EMAIL','FIREBASE_SERVICE_PRIVATE_KEY'];
export function targets(c){
  const keys=['environment','firebaseProject','hostingSite','workerName','cloudflareAccountId','workersSubdomain','firebaseWeb'];
  if(!c||Object.keys(c).length!==keys.length||!keys.every(key=>Object.hasOwn(c,key)))fail('Unexpected staging configuration keys');
  if(c.environment!=='staging'||![c.firebaseProject,c.hostingSite,c.workerName].every(x=>typeof x==='string'&&stagingName.test(x)&&x!==production))
    fail('Explicit staging identifiers required');
  if(!/^[a-f0-9]{32}$/.test(c.cloudflareAccountId)||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.workersSubdomain))
    fail('Confirmed Cloudflare account and Workers subdomain required');
  const web=c.firebaseWeb;
  if(!web||Object.keys(web).sort().join(',')!=='apiKey,appId,authDomain,projectId'||
    !/^AIza[A-Za-z0-9_-]{35}$/.test(web.apiKey)||!/^1:\d+:web:[a-f0-9]+$/.test(web.appId)||
    web.projectId!==c.firebaseProject||web.authDomain!==c.firebaseProject+'.firebaseapp.com')
    fail('Firebase web configuration must belong to the staging project');
  return {...c,origin:'https://'+c.hostingSite+'.web.app',worker:'https://'+c.workerName+'.'+c.workersSubdomain+'.workers.dev'};
}
function source(revision,path){
  return execFileSync('git',['show',revision+':'+path],{maxBuffer:32*1024*1024});
}
const frontend=['index.html','workspace.css','favicon.ico','favicon.png','SSG Operator Tool Logo.png','firebase-adapter.js',
  'guide-order.js','live-config.js','live-model.js','live-client.js','live-clock.js','live-dom.js','live-worker.js',
  'onsite-tech-view.js','program-flow-export.js','program-sequence-export.js'];
const media=['Blue Orange Formal','Blue Spotlights','Green Lens','Light Blue Zoom Flares','Pink Lens','Sky'];
for(const name of media)frontend.push('video-backgrounds/'+name+'.mp4','video-backgrounds/posters/'+name+'.jpg');
function replaceOnce(input,pattern,replacement){
  const result=input.replace(pattern,replacement);
  if(input===result)fail('Unexpected frontend source format');
  return result;
}
function stage(c,revision){
  const dir=mkdtempSync(join(tmpdir(),'ssg-stage-'));
  function put(path,data){
    mkdirSync(resolve(dir,path,'..'),{recursive:true});
    writeFileSync(join(dir,path),data);
  }
  for(const path of frontend){
    let content=source(revision,path);
    if(path==='firebase-adapter.js'){
      let adapter=replaceOnce(content.toString(),/  const firebaseConfig = [^\n]+\n[\s\S]+?(?=  const auth =)/,
        '  if (!firebase.apps.length) firebase.initializeApp('+JSON.stringify(c.firebaseWeb)+');\n');
      adapter=replaceOnce(adapter,/  if\(emulator\)\{[\s\S]+?\n  \}\n/,'');
      adapter=replaceOnce(adapter,/  const liveEndpoint=emulator[^\n]+/,'  const liveEndpoint=window.SSG_LIVE_URL;');
      content=Buffer.from(adapter);
    }
    if(path==='live-config.js')content=Buffer.from('window.SSG_LIVE_URL = '+JSON.stringify(c.worker+'/')+';\n');
    if(path==='live-worker.js'){
      content=Buffer.from(replaceOnce(content.toString(),/&&\!\(endpoint\.protocol==='http:'&&endpoint\.hostname==='127\.0\.0\.1'\)/,''));
    }
    if(/\.(?:html|js|css)$/.test(path)&&/ssg-program-operator-tool\.(?:firebaseapp|web\.app|firebasestorage)|127\.0\.0\.1|localhost|demo-ssg-step4|BEGIN PRIVATE KEY|useEmulator\(/i.test(content.toString()))
      fail('Unsafe staging Hosting entry '+path);
    put('public/'+path,content);
  }
  const all=(p,prefix='')=>readdirSync(p,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?all(join(p,entry.name),prefix+entry.name+'/'):[prefix+entry.name]);
  if(all(join(dir,'public')).sort().join('\n')!==frontend.toSorted().join('\n'))fail('Hosting allowlist mismatch');
  for(const path of ['worker/auth.mjs','worker/firestore.mjs','worker/index.mjs','worker/model.mjs','live-model.js','firestore.step4.rules','firestore.step4.indexes.json'])
    put(path,source(revision,path));
  put('firebase.json',JSON.stringify({
    firestore:{rules:'firestore.step4.rules',indexes:'firestore.step4.indexes.json'},
    hosting:{site:c.hostingSite,public:'public',headers:[{source:'**',headers:[
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'}
    ]}]}
  },null,2));
  put('wrangler.json',JSON.stringify({
    name:'ssg-staging-explicit-environment-required',main:'worker/index.mjs',compatibility_date:'2025-09-01',
    account_id:c.cloudflareAccountId,workers_dev:false,preview_urls:false,
    env:{staging:{name:c.workerName,workers_dev:true,preview_urls:false,
      vars:{ENVIRONMENT:'staging',FIREBASE_PROJECT:c.firebaseProject,FIREBASE_WEB_API_KEY:c.firebaseWeb.apiKey,FRONTEND_ORIGIN:c.origin},
      durable_objects:{bindings:[{name:'PROGRAMS',class_name:'LiveProgram'}]},
      migrations:[{tag:'v1',new_sqlite_classes:['LiveProgram']}]}}
  },null,2));
  const hashes=Object.fromEntries(all(join(dir,'public')).map(path=>[path,createHash('sha256').update(readFileSync(join(dir,'public',path))).digest('hex')]));
  put('manifest.json',JSON.stringify({revision,files:hashes},null,2));
  return dir;
}
function cli(name,args,cwd,json=false){
  const command=process.env.SSG_STAGING_BIN_DIR&&!name.startsWith('/')?join(process.env.SSG_STAGING_BIN_DIR,name):name;
  const result=spawnSync(command,args,{cwd,encoding:'utf8',stdio:json?['ignore','pipe','pipe']:'inherit'});
  if(result.status!==0)fail(name+' command failed. Verify authorization and the explicit staging targets.');
  if(json)return JSON.parse(result.stdout);
}
async function checkRemote(c,dir){
  const token=process.env.CLOUDFLARE_API_TOKEN;
  if(!token)fail('Cloudflare staging deployment token is required for account verification');
  const account=await fetch('https://api.cloudflare.com/client/v4/accounts/'+c.cloudflareAccountId+'/workers/subdomain',{
    redirect:'error',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)
  });
  const subdomain=account.ok?(await account.json()).result?.subdomain:null;
  if(subdomain!==c.workersSubdomain)fail('Workers subdomain did not match the explicit Cloudflare account');
  const firebase=['--project',c.firebaseProject,'--config','firebase.json'];
  const sites=cli('firebase',['hosting:sites:list',...firebase,'--json'],dir,true);
  const list=Array.isArray(sites.result)?sites.result:sites.result?.sites;
  if(!list?.some(site=>site.name?.split('/').at(-1)===c.hostingSite&&site.defaultUrl===c.origin))
    fail('Hosting site membership could not be verified in the explicit Firebase project');
  const apps=cli('firebase',['apps:list','WEB',...firebase,'--json'],dir,true);
  if(!Array.isArray(apps.result)||!apps.result.some(app=>app.appId===c.firebaseWeb.appId))
    fail('Firebase Web App ID was not found in the staging project');
  const sdk=cli('firebase',['apps:sdkconfig','WEB',c.firebaseWeb.appId,...firebase,'--json'],dir,true).result?.sdkConfig;
  if(!sdk||Object.entries(c.firebaseWeb).some(([key,value])=>sdk[key]!==value))fail('Firebase SDK configuration did not match the registered staging Web App');
  const secrets=cli('wrangler',['secret','list','--env','staging','--config','wrangler.json'],dir,true);
  if(!Array.isArray(secrets)||!secretNames.every(name=>secrets.some(secret=>secret.name===name)))fail('Required encrypted Worker secret names are missing');
}
export async function prepare(mode,settings,revision){
  if(!['build','preflight','deploy-worker','deploy-firebase'].includes(mode)||!settings||!/^[0-9a-f]{40}$/.test(revision||''))
    fail('Usage: node staging/prepare.mjs build|preflight|deploy-worker|deploy-firebase SETTINGS EXACT_COMMIT');
  const branch=git('branch','--show-current');
  const uiBuild=mode==='build'&&branch===uiRevisionBranch;
  if((branch!=='ssg-operate-v2-development'&&!uiBuild)||git('rev-parse','HEAD')!==revision||git('status','--porcelain'))
    fail('Require an approved staging branch at the exact requested revision with a clean worktree');
  if(uiBuild){
    git('merge-base','--is-ancestor',uiRevisionBase,revision);
    git('diff','--exit-code',uiRevisionBase,revision,'--','.',':(exclude)index.html',':(exclude)workspace.css',
      ':(exclude)tests/prompter-ui.cjs',':(exclude)staging/prepare.mjs',':(exclude)staging/deploy-hosting.mjs');
  }
  const c=targets(JSON.parse(readFileSync(settings,'utf8'))), dir=stage(c,revision);
  console.log('Staging package',dir,revision,c.firebaseProject,c.hostingSite,c.workerName,c.origin,c.worker);
  if(mode==='build')return dir;
  await checkRemote(c,dir);
  cli('wrangler',['deploy','--env','staging','--config','wrangler.json','--dry-run','--outdir','bundle'],dir);
  if(mode==='deploy-firebase')cli(process.execPath,[resolve('staging/probe.mjs'),resolve(settings)],process.cwd());
  console.log('PASS target, Hosting allowlist, staging-only bindings and remote secret names');
  if(mode==='deploy-worker')cli('wrangler',['deploy','--env','staging','--config','wrangler.json'],dir);
  if(mode==='deploy-firebase')cli('firebase',['deploy','--only','firestore:rules,firestore:indexes,hosting','--project',c.firebaseProject,'--config','firebase.json'],dir);
}
if(process.argv[1]&&resolve(process.argv[1])===new URL(import.meta.url).pathname){
  prepare(...process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
