import {execFileSync} from 'node:child_process';
import {closeSync,existsSync,fsyncSync,mkdirSync,openSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {atomic,backup,load,privateDirectory,project,readCeiling,coverage,restore,sha,transport,verify} from './backup.mjs';
import {review} from './compatibility.mjs';
import {capture,confirmAuthInConsole} from './metadata.mjs';

export const application='af3327fada782ed74885ea728f9ac972a1050417';
export const v1='1118284794bb8820bd8e517a4f0d12bee4c7da1f';
const acceptedSealRevision='bb979c28d033320e0579784d9b5629bfc58e4231';
const legacySite='https://protestadesnathangabriel-ssgchair.github.io/ssg-program-operator-tool/';
export const hostingSite='ssgoperate';
export const root='https://ssgoperate.web.app';
export const site=root+'/';
export const staging={firebase:'ssg-operate-v2-staging',site:'https://ssg-operate-v2-staging.web.app',
  worker:'ssg-operate-v2-staging.protestadesnathangabriel-ssggov.workers.dev'};
export const workerName='ssg-operate-v2-production';
const branch='ssg-operate-v2-production-preparation';
const repository='protestadesnathangabriel-ssgchair/ssg-program-operator-tool';
const readApproval='AUTHORIZE-READ-ONLY-PRODUCTION-INCLUDING-PRIVATE-FIRESTORE';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:16*1024*1024}).trim();
const file=(ref,name)=>execFileSync('git',['show',ref+':'+name],{maxBuffer:32*1024*1024});
const check=(condition,message)=>{if(!condition)throw Error(message);};

export function checkRepository(revision,liveMain=v1){
  check(/^[a-f0-9]{40}$/.test(liveMain),'Require the exact published main SHA');
  check(/^[a-f0-9]{40}$/.test(revision||'')&&git('rev-parse','HEAD')===revision&&
    git('branch','--show-current')===branch&&!git('status','--porcelain'),'Require clean preparation branch at exact approved revision');
  check([ 'https://github.com/'+repository+'.git','https://github.com/'+repository,
    'git@github.com:'+repository+'.git'].includes(git('remote','get-url','origin')),'Repository mismatch');
  execFileSync('git',['merge-base','--is-ancestor',application,revision]);
  execFileSync('git',['diff','--exit-code',application,revision,'--','.',':(exclude)production',':(exclude)tests/production-preparation.mjs',
    ':(exclude)PRODUCTION-TRANSITION.md']);
  const refs=git('ls-remote','origin','refs/heads/main','refs/heads/ssg-operate-v2-development');
  check(refs.includes(liveMain+'\trefs/heads/main')&&refs.includes(application+'\trefs/heads/ssg-operate-v2-development'),'Protected refs differ');
}

export function verifyHostingProject(reply){
  const sites=Array.isArray(reply?.result)?reply.result:reply?.result?.sites;
  const match=sites?.filter?.(entry=>entry.name?.split('/').at(-1)===hostingSite);
  check(reply?.status==='success'&&match?.length===1&&
    [root,site].includes(match[0].defaultUrl),'Existing ssgoperate Hosting site was not verified on the production Firebase project');
}
function readHosting(){
  const reply=JSON.parse(execFileSync('firebase',['hosting:sites:list','--project',project,'--json'],{
    encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000
  }));
  verifyHostingProject(reply);
}

function readPages(){
  const pages=JSON.parse(execFileSync('gh',['api','repos/'+repository+'/pages','--jq','{source,build_type,html_url}'],{
    encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000
  }));
  check(pages.source?.branch==='main'&&pages.source.path==='/'&&pages.build_type==='legacy'&&pages.html_url===legacySite,
    'Production Pages settings differ from the verified v1 mechanism');
  return pages;
}

async function verifyV1(){
  const files={};
  for(const name of ['', 'index.html','firebase-adapter.js']){
    const url=new URL(legacySite+name);
    url.searchParams.set('baseline',v1);
    const response=await fetch(url,{redirect:'error',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(30000)});
    const expected=sha(file(v1,name||'index.html'));
    check(response.ok&&sha(Buffer.from(await response.arrayBuffer()))===expected,
      'Served v1 differs from the protected baseline: '+(name||'/'));
    files[name||'/']=expected;
  }
  return {revision:v1,site:legacySite,files,checkedAt:new Date().toISOString()};
}

function publicFirebase(){
  const data=file(v1,'firebase-adapter.js').toString();
  const config=JSON.parse(data.match(/const firebaseConfig = (\{[^\n]+\});/)?.[1]||'null');
  check(config?.projectId===project&&config.authDomain===project+'.firebaseapp.com','Production web config mismatch');
  return config;
}

export function validateTargets(settings){
  check(settings?.production?.firebase===project&&settings.production.site===site&&settings.production.hostingSite===hostingSite&&settings.production.workerName===workerName&&
    /^[a-f0-9]{32}$/.test(settings.production.accountId||'')&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(settings.production.subdomain||''),
    'Production targets mismatch');
  check(Object.entries(staging).every(([key,value])=>settings.staging?.[key]===value),'Staging targets mismatch');
  const worker=workerName+'.'+settings.production.subdomain+'.workers.dev';
  check(worker!==staging.worker,'Staging Worker cannot be reused');
  return worker;
}

export function requireRelease({evidence,manifestSha,metadataSha,reviewSha,revision,worker,accountId}){
  check(evidence?.authorization==='OWNER AUTHORIZES CONTROLLED PRODUCTION RELEASE'&&evidence.application===application&&
    evidence.preparation===revision&&evidence.backupSha256===manifestSha&&evidence.backupCoverage===coverage&&evidence.metadataSha256===metadataSha&&evidence.reviewSha256===reviewSha&&
    evidence.productionWorker===worker&&evidence.productionAccountId===accountId&&evidence.productionHostingSite===hostingSite&&evidence.productionHostingUrl===site,
    'Owner release authorization or evidence mismatch');
  const now=Date.now(), time=Date.parse(evidence.checkedAt);
  check(Number.isFinite(time)&&time<=now&&now-time<=60*60*1000,'Refresh the owner release checks');
  for(const flag of ['targetedProtectionReconciledUnderFreeze','identityAndRoleChecksComplete','legacyDraftsReconciled','editsFrozen',
    'pendingEditsReconciled','dedicatedNamespaceConfirmed','requiredIndexesReady','stagingIndependentlyVerified',
    'freePlansConfirmed','maintenancePlanReady','excludedDataProtectionAccepted','hostingDomainAuthConfirmed'])check(evidence[flag]===true,'Missing owner attestation: '+flag);
  requireQuotaClearance(evidence);
}

export function requireQuotaClearance(evidence){
  check(evidence.durableObjectErrorsReviewed===true&&
    evidence.durableObjectErrorDisposition==='OWNER REVIEWED HISTORICAL ERRORS AND ACCEPTS RESIDUAL UNCERTAINTY',
    'Review Durable Object errors and record the owner disposition before release');
  const conditional=evidence.egressException;
  if(conditional!==null&&conditional!==undefined){
    check(conditional.authorization==='OWNER ACCEPTS UNKNOWN FIRESTORE EGRESS FOR PRODUCTION OPERATIONS'&&
      conditional.reason==='NO_MATCHING_EGRESS_SERIES'&&conditional.stopConditionsAccepted===true,
    'Explicit owner acceptance of unknown Firestore egress and stop conditions is required');
  }
  for(const item of ['firestoreReads','firestoreWrites','firestoreDeletes','firestoreStorage','firestoreEgress',
    'auth','workerRequests','workerCpu','doRequests','doDuration','sqliteReads','sqliteWrites','sqliteStorage']){
    const load=evidence.quota?.[item];
    if(item==='firestoreEgress'&&conditional){
      check(load===null,'Conditional Firestore egress must remain unknown (null)');
      continue;
    }
    let baseline=load?.usedPercent;
    if(baseline===null&&item==='workerCpu'&&load.basis==='staging-p99-planning-proxy'&&load.proxyMs===3.19){
      baseline=31.9;
    }
    if(baseline===null&&['firestoreWrites','firestoreDeletes'].includes(item)&&
      load.basis==='rounded-dashboard-zero'&&load.displayedPercent===0){
      baseline=1;
    }
    check(load&&Number.isFinite(baseline)&&baseline>=0&&baseline<60&&
      Number.isFinite(load.projectedPercent)&&load.projectedPercent>=baseline&&load.projectedPercent<80,
    'Quota gate failed: '+item);
  }
}

export function buildPackage(dir,settings){
  const worker=validateTargets(settings), config=publicFirebase();
  mkdirSync(join(dir,'public'),{mode:0o700});
  mkdirSync(join(dir,'worker'),{mode:0o700});
  const assets=['index.html','workspace.css','favicon.ico','favicon.png','SSG Operator Tool Logo.png','firebase-adapter.js','guide-order.js',
    'live-config.js','live-model.js','live-client.js','live-clock.js','live-dom.js','live-worker.js',
    'onsite-tech-view.js','program-flow-export.js','program-sequence-export.js'];
  const backgrounds=['Blue Orange Formal','Blue Spotlights','Green Lens','Light Blue Zoom Flares','Pink Lens','Sky'];
  for(const name of backgrounds)assets.push('video-backgrounds/'+name+'.mp4','video-backgrounds/posters/'+name+'.jpg');
  const hashes={};
  for(const asset of assets){
    let bytes=file(application,asset);
    if(asset==='live-config.js')bytes=Buffer.from('window.SSG_LIVE_URL = '+JSON.stringify('https://'+worker+'/')+';\n');
    mkdirSync(resolve(dir,'public',asset,'..'),{recursive:true,mode:0o700});
    writeFileSync(join(dir,'public',asset),bytes,{mode:0o600,flag:'wx'});
    hashes[asset]=sha(bytes);
  }
  check(assets.length===28,'Unexpected approved frontend asset count');
  for(const name of ['worker/auth.mjs','worker/firestore.mjs','worker/index.mjs','worker/model.mjs','live-model.js','firestore.step4.rules'])
    writeFileSync(join(dir,name),file(application,name),{flag:'wx',mode:0o600});
  atomic(join(dir,'wrangler.json'),{name:workerName,main:'worker/index.mjs',account_id:settings.production.accountId,
    compatibility_date:'2025-09-01',workers_dev:true,preview_urls:false,
    vars:{ENVIRONMENT:'production',FIREBASE_PROJECT:project,FIREBASE_WEB_API_KEY:config.apiKey,FRONTEND_ORIGIN:root},
    durable_objects:{bindings:[{name:'PROGRAMS',class_name:'LiveProgram'}]},
    migrations:[{tag:'v1',new_sqlite_classes:['LiveProgram']}]});
  atomic(join(dir,'frontend-manifest.json'),{application,site,files:hashes});
  atomic(join(dir,'firebase.json'),{firestore:{rules:'firestore.step4.rules'},hosting:{site:hostingSite,public:'public'}});
  atomic(join(dir,'freeze.firebase.json'),{firestore:{rules:'freeze.rules'}});
  writeFileSync(join(dir,'freeze.rules'),readFileSync(new URL('./freeze.rules',import.meta.url)),{mode:0o600,flag:'wx'});
}

export async function verifyAssets(manifest,request=fetch){
  check(manifest.application===application&&manifest.site===site&&Object.keys(manifest.files||{}).length===28,'Wrong frontend manifest');
  for(const [name,digest] of [['',manifest.files['index.html']],...Object.entries(manifest.files)]){
    check(!name.split('/').some(part=>part==='..'||part==='.')&&/^[a-f0-9]{64}$/.test(digest||''),'Invalid asset manifest entry');
    const url=new URL(site+name.split('/').map(encodeURIComponent).join('/'));
    url.searchParams.set('candidate',application);
    const response=await request(url,{redirect:'error',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(30000)});
    check(response.ok&&sha(Buffer.from(await response.arrayBuffer()))===digest,'Published asset mismatch: '+(name||'/'));
  }
}

function positive(value,limit){
  const number=Number(value);
  check(Number.isSafeInteger(number)&&number>0&&number<=limit,'Explicit budget missing or exceeds ceiling');
  return number;
}
async function main([mode,revision,directory,...args]){
  check(['prepare','verify','restore-dry-run','restore-create-only','release-package','verify-published'].includes(mode),'Unknown production preparation command');
  if(mode!=='verify')checkRepository(revision,mode.startsWith('restore-')?(args[0]||''):v1);
  const dir=privateDirectory(directory);
  if(mode==='verify-published'){
    readHosting();
    const manifestPath=join(dir,'frontend-manifest.json');
    check(/^[a-f0-9]{64}$/.test(args[0]||'')&&sha(readFileSync(manifestPath))===args[0],'Approved frontend manifest SHA-256 mismatch');
    await verifyAssets(load(manifestPath));
    console.log('PUBLISHED ASSETS VERIFIED');
    return;
  }
  if(mode==='prepare'){
    const [approval,readLimit,callLimit,metadataLimit]=args;
    check(approval===readApproval&&args.length===4,'Explicit owner read-only authorization required');
    const reads=positive(readLimit,readCeiling),calls=positive(callLimit,readCeiling),metadataCalls=positive(metadataLimit,100);
    const metadataFile=join(dir,'production-metadata.json');
    const pagesFile=join(dir,'v1-pages.json'), servedFile=join(dir,'v1-served.json');
    atomic(pagesFile,readPages());
    atomic(servedFile,await verifyV1());
    if(!existsSync(metadataFile))atomic(metadataFile,await capture({calls:metadataCalls,confirmAuth:confirmAuthInConsole}));
    const metadata=load(metadataFile);
    check(metadata.project===project&&Array.isArray(metadata.rules)&&metadata.rules.length,'Live rules backup is missing');
    const archive=join(dir,'v1-website.tar');
    if(!existsSync(archive)){
      const temp=archive+'.incomplete';
      const fd=openSync(temp,'wx',0o600);
      try{execFileSync('git',['archive',v1],{stdio:['ignore',fd,'ignore']});fsyncSync(fd);}
      finally{closeSync(fd);}
      renameSync(temp,archive);
    }
    let checkpointReads=0;
    try{
      if(!existsSync(join(dir,'manifest.json')))await backup({dir,projectId:project,readLimit:reads,
        request:transport(project,{reads,calls}),progress:(_count,reserved)=>{checkpointReads=reserved;}});
      else checkpointReads=verify(dir,project).manifest.reservedReads;
    }finally{
      const checkpoint=join(dir,'checkpoint.json');
      if(existsSync(checkpoint))checkpointReads=load(checkpoint).reservedReads??checkpointReads;
      console.log('Targeted reserved Firestore document reads',checkpointReads,'of',reads,'(maximum 1000)');
    }
    check(checkpointReads<=reads,'Existing targeted protection exceeds the selected budget');
    const result=review(dir,project);
    if(!metadata.identity?.googleEnabled||!metadata.identity.authorizedDomains?.includes(new URL(root).hostname)){
      result.findings.push({category:'production-google-auth-or-domain-not-ready'});
      result.passed=false;
    }
    atomic(join(dir,'compatibility-private.json'),result);
    const seal={application,v1,revision,project,backupCoverage:coverage,reservedReads:checkpointReads,archiveSha256:sha(readFileSync(archive)),pagesSha256:sha(readFileSync(pagesFile)),servedV1Sha256:sha(readFileSync(servedFile)),
      manifestSha256:result.manifest,metadataSha256:sha(readFileSync(metadataFile)),
      reviewSha256:sha(readFileSync(join(dir,'compatibility-private.json')))};
    atomic(join(dir,'production-seal.json'),seal);
    console.log(JSON.stringify({seal,counts:result.counts,blockingFindings:result.findings.length}));
    if(!result.passed)throw Error('Compatibility preflight blocked. Review private compatibility findings.');
    return;
  }
  if(mode==='verify'){
    check(/^[a-f0-9]{64}$/.test(args[0]||''),'An independently saved manifest SHA-256 is required');
    const result=verify(dir,project,args[0]);
    console.log(JSON.stringify({sha256:result.digest,documents:result.manifest.documents,coverage,reservedReads:result.manifest.reservedReads}));
    return;
  }
  if(mode.startsWith('restore-')){
    const [,expected,readLimit,callLimit,authorization,writeLimit]=args;
    const apply=mode==='restore-create-only';
    if(apply)check(authorization==='OWNER-AUTHORIZES-CREATE-ONLY-ORIGINAL-PRODUCTION','Explicit emergency restore authorization required');
    else check(authorization===readApproval,'Explicit read-only authorization is required for private restore comparison');
    const result=await restore({dir,source:project,target:project,expected,
      request:transport(project,{reads:positive(readLimit,40000),calls:positive(callLimit,80000)}),
      apply,maxWrites:apply?positive(writeLimit,1000):0});
    console.log(JSON.stringify(result));
    return;
  }
  const [settingsPath,evidencePath]=args;
  const settings=load(settingsPath), worker=validateTargets(settings);
  readHosting();
  const evidence=load(evidencePath);
  check(/^[a-f0-9]{64}$/.test(evidence.backupSha256||''),'Independent backup digest missing');
  const result=review(dir,project,evidence.backupSha256);
  check(result.passed&&load(join(dir,'compatibility-private.json')).passed===true,'Blocking private compatibility findings');
  const metadataSha=sha(readFileSync(join(dir,'production-metadata.json'))),
    reviewSha=sha(readFileSync(join(dir,'compatibility-private.json')));
  const seal=load(join(dir,'production-seal.json'));
  check(seal.application===application&&seal.v1===v1&&[acceptedSealRevision,revision].includes(seal.revision)&&seal.project===project&&seal.backupCoverage===coverage&&seal.reservedReads===result.reservedReads&&
    seal.manifestSha256===result.manifest&&seal.metadataSha256===metadataSha&&seal.reviewSha256===reviewSha&&
    seal.archiveSha256===sha(readFileSync(join(dir,'v1-website.tar')))&&
    seal.pagesSha256===sha(readFileSync(join(dir,'v1-pages.json')))&&
    seal.servedV1Sha256===sha(readFileSync(join(dir,'v1-served.json'))),'Recovery seal mismatch');
  requireRelease({evidence,manifestSha:result.manifest,metadataSha,reviewSha,revision,worker,accountId:settings.production.accountId});
  const release=join(dir,'release-'+revision);
  check(!existsSync(release),'Use a fresh release directory');
  mkdirSync(release,{mode:0o700});
  buildPackage(release,settings);
  console.log('GUARDED PACKAGE PREPARED',release,sha(readFileSync(join(release,'frontend-manifest.json'))));
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
