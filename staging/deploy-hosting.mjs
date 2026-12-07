// Owner-operated Hosting release. The backend baseline is the approved staging Worker revision.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepare,targets,uiRevisionBranch} from './prepare.mjs';

const backendBaseline='364753b455c4c5340a3ca84417b3dd9242eab79f';
const firebaseVersion='14.27.0';
const run=(command,args)=>execFileSync(command,args,{encoding:'utf8',stdio:['inherit','pipe','inherit']}).trim();
const check=(condition,message)=>{if(!condition)throw Error(message);};

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export function verifyHostingSite(sites,target){
  const list=Array.isArray(sites.result)?sites.result:sites.result?.sites;
  check(sites.status==='success'&&list?.some(site=>site.name?.split('/').at(-1)===target.hostingSite&&site.defaultUrl===target.origin),
    'The exact Hosting site was not verified in the explicit staging Firebase project.');
}

export async function verifyServedAssets(origin,approved,files,request=fetch){
  for(const [file,expected] of files){
    const url=new URL('/'+file.split('/').map(encodeURIComponent).join('/'),origin);
    url.searchParams.set('revision',approved);
    const response=await request(url,{redirect:'error',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(30000)});
    check(response.ok,'Hosting returned HTTP '+response.status+' for '+(file||'/'));
    check(sha(Buffer.from(await response.arrayBuffer()))===expected,'Served SHA-256 mismatch for '+(file||'/'));
  }
}

async function deploy(approved){
  check(/^[a-f0-9]{40}$/.test(approved||'')&&process.argv.length===3,'Supply the full approved candidate SHA.');
  const home=homedir();
  const workspace=readFileSync(join(home,'.ssg-staging-workdir'),'utf8').trim();
  check(workspace.startsWith('/'),'The saved staging checkout must be an absolute path.');
  process.chdir(workspace);
  check(realpathSync(join('staging','deploy-hosting.mjs'))===fileURLToPath(import.meta.url),'Run the script from the saved staging checkout.');
  check(['ssg-operate-v2-development',uiRevisionBranch].includes(run('git',['branch','--show-current'])),
    'Use an approved staging Hosting branch.');
  check(run('git',['rev-parse','HEAD'])===approved&&!run('git',['status','--porcelain']),'Require the approved revision and a clean working tree.');
  run('git',['diff','--exit-code',backendBaseline,approved,'--','worker','wrangler.toml','live-model.js',
    'firestore.step4.rules','firestore.step4.indexes.json','firestore.rules','firebase.json','firebase.step4.json']);
  const settings=resolve('staging.local.json');
  const target=targets(JSON.parse(readFileSync(settings,'utf8')));
  const tools=join(home,'.ssg-staging-tools','firebase-'+firebaseVersion);
  const firebase=join(tools,'node_modules','.bin','firebase');
  let version;
  try{version=run(firebase,['--version']);}catch{}
  if(version!==firebaseVersion){
    mkdirSync(tools,{recursive:true});
    execFileSync('npm',['install','--prefix',tools,'--no-save','--no-package-lock','firebase-tools@'+firebaseVersion],{stdio:'inherit'});
    check(run(firebase,['--version'])===firebaseVersion,'Firebase CLI version mismatch.');
  }

  const dir=await prepare('build',settings,approved);
  const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
  const options=['--project',target.firebaseProject,'--config',join(dir,'firebase.json')];
  const sites=JSON.parse(run(firebase,['hosting:sites:list',...options,'--json']));
  verifyHostingSite(sites,target);
  check(manifest.revision===approved,'Hosting manifest revision mismatch.');
  const files=Object.entries(manifest.files);
  for(const [file,expected] of files)check(sha(readFileSync(join(dir,'public',file)))===expected,'Package mismatch for '+file);
  execFileSync(firebase,['deploy','--only','hosting',...options],{cwd:dir,stdio:'inherit'});

  await verifyServedAssets(target.origin,approved,[['',manifest.files['index.html']],...files]);
  console.log('DEPLOYMENT VERIFIED',approved,target.origin,files.length+' assets');
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  deploy(process.argv[2]).catch(error=>{
    console.error(error.message);
    process.exitCode=1;
  });
}
