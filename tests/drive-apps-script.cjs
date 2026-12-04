const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const {readFileSync,writeFileSync,mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const {execFileSync}=require('node:child_process');
const {rootId,mediaRecord,documents}=require('../staging/drive-media/indexer.mjs');
const {buildMediaPlan}=require('../staging/drive-media/planning.mjs');
const {loadExport}=require('../staging/drive-apps-script/convert.mjs');
const {digest}=require('../staging/library-migration/firestore.mjs');
const source=readFileSync('staging/drive-apps-script/Code.gs','utf8');
const manifestConfig=require('../staging/drive-apps-script/appsscript.json');
const folder='application/vnd.google-apps.folder';
const entry=(id,parent,fields={})=>({id,parents:[parent],name:'Synthetic Café '+id,mimeType:'video/mp4',
  webViewLink:'https://drive.google.com/file/d/'+id+'/view',...fields});
const directory=(id,parent)=>entry(id,parent,{mimeType:folder});
const hash=raw=>createHash('sha256').update(raw).digest('hex');

function harness(pages,options={}){
  const files=new Map(), props=new Map(), triggers=new Set(), logs=[], calls=[];
  let busy=false, now=1700000000000, failUpdate=false;
  const context={
    Date:class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props.get(key)||null,setProperty:(key,value)=>props.set(key,value),
      deleteProperty:key=>props.delete(key)})},
    LockService:{getScriptLock:()=>({tryLock(){if(busy)return false;busy=true;return true;},releaseLock(){busy=false;}})},
    Drive:{Files:{
      get(id){
        if(id===rootId)return {id,name:'Synthetic root',mimeType:folder};
        assert(files.has(id));
        return {...files.get(id),id,shared:false};
      },
      list(params){
        const parent=params.q.split("'")[1], key=parent+(params.pageToken?':'+params.pageToken:'');
        calls.push(key);
        now+=options.cost||1;
        const result=pages[key];
        if(typeof result==='function')return result();
        assert(result,'Unexpected metadata request '+key);
        return result;
      },
      create(meta,blob){
        assert.notEqual(meta.parents?.[0],rootId);
        if(meta.parents)assert(files.has(meta.parents[0]));
        const id=randomUUID();
        files.set(id,{...meta,text:blob?.text||''});
        return {id,shared:false};
      },
      update(meta,id,blob){
        assert(files.has(id));
        if(failUpdate){failUpdate=false;throw Error('Injected checkpoint write interruption');}
        files.get(id).text=blob.text;
        return {id};
      }
    }},
    UrlFetchApp:{fetch(url,opts){
      const match=/^https:\/\/www.googleapis.com\/drive\/v3\/files\/([\w-]+)\?alt=media$/.exec(url);
      assert(match&&files.has(match[1])&&match[1]!==rootId);
      assert.equal(opts.followRedirects,false);
      return {getResponseCode:()=>200,getContentText:()=>files.get(match[1]).text};
    }},
    Utilities:{newBlob:(text,_type,name)=>({text,name}),getUuid:randomUUID,sleep:ms=>{now+=ms;},
      computeDigest:(_algo,text)=>[...createHash('sha256').update(text).digest()],
      DigestAlgorithm:{SHA_256:'sha'},Charset:{UTF_8:'utf8'}},
    ScriptApp:{getOAuthToken:()=> 'synthetic',getProjectTriggers:()=>[...triggers],deleteTrigger:trigger=>triggers.delete(trigger),
      newTrigger:name=>({timeBased:()=>({after:()=>({create:()=>triggers.add({getHandlerFunction:()=>name})})})})},
    console:{log:message=>logs.push(JSON.parse(message.startsWith('{')?message:'{}'))}
  };
  const api=runInNewContext(source+'\n({startScan,resumeScan,continueScan,enableContinuation,pauseScan,cancelScan,progress,exportIndex})',context);
  return {api,files,props,triggers,logs,calls,
    state:()=>JSON.parse(files.get(JSON.parse(props.get('scan')).checkpoint).text),
    failUpdate:()=>{failUpdate=true;},setBusy:value=>{busy=value;}};
}

function exportFiles(h,directory){
  h.api.exportIndex();
  const exported=h.logs.at(-1);
  for(const file of h.files.values())if(file.parents?.[0]===exported.folder)writeFileSync(join(directory,file.name),file.text);
  return join(directory,exported.manifest);
}

test('native scopes are metadata-only for source and limited to app-created writes',()=>{
  assert.deepEqual(manifestConfig.dependencies.enabledAdvancedServices,[{userSymbol:'Drive',serviceId:'drive',version:'v3'}]);
  assert.deepEqual(manifestConfig.oauthScopes.sort(),[
    'drive.metadata.readonly','drive.file','script.external_request','script.scriptapp'
  ].map(scope=>'https://www.googleapis.com/auth/'+scope).sort());
  assert(!/function do(?:Get|Post)\(/.test(source));
});

test('checkpoint interruption, retries, denied folders, deduplication and cancellation preserve boundaries',()=>{
  let attempt=0;
  const pages={
    [rootId]:{files:[directory('first',rootId),directory('denied',rootId),entry('short',rootId,{mimeType:'application/vnd.google-apps.shortcut'})],nextPageToken:'more'},
    [rootId+':more']:{files:[directory('first',rootId),entry('duration',rootId,{videoMediaMetadata:{durationMillis:'95500'}})]},
    first:()=>{
      if(attempt++===0)throw Error('429 rate limit');
      return {files:[directory(rootId,'first'),entry('missing', 'first')]};
    },
    denied:()=>{throw Error('403 forbidden');}
  };
  const h=harness(pages);
  h.api.startScan();
  h.setBusy(true);
  assert.throws(()=>h.api.resumeScan(),/lock/);
  h.setBusy(false);
  h.failUpdate();
  assert.throws(()=>h.api.resumeScan(),/Scan stopped/);
  assert.equal(h.state().recordCount,0);
  h.api.resumeScan();
  assert.equal(h.state().status,'completed');
  assert.equal(h.state().recordCount,2);
  assert.equal(h.state().shortcuts,1);
  assert.deepEqual(h.state().unavailable,['denied']);
  assert.equal(h.triggers.size,0);

  const abandoned=harness(pages);
  abandoned.api.startScan();
  abandoned.api.cancelScan();
  assert.equal(abandoned.state().status,'cancelled');
  abandoned.api.resumeScan();
  assert.equal(abandoned.calls.length,0);
  assert.throws(()=>abandoned.api.exportIndex(),/completed/);
});

test('execution cutoff, pause and automatic resume across large paginated scans',async()=>{
  const pages={};
  for(let page=0;page<12;page++){
    pages[rootId+(page?':'+page:'')]={files:Array.from({length:200},(_,index)=>
      entry('asset-'+page+'-'+index,rootId)),...(page<11?{nextPageToken:String(page+1)}:{})};
  }
  const h=harness(pages,{cost:42000});
  h.api.startScan();
  h.api.enableContinuation();
  h.api.resumeScan();
  assert.equal(h.state().status,'yielded');
  assert(h.state().recordCount>0&&h.state().recordCount<2400);
  assert.equal(h.triggers.size,1);
  h.api.pauseScan();
  assert.equal(h.triggers.size,0);
  const before=h.calls.length;
  h.api.continueScan();
  assert.equal(h.calls.length,before);
  h.api.resumeScan();
  while(h.state().status==='yielded')h.api.continueScan();
  assert.equal(h.state().status,'completed');
  assert.equal(h.triggers.size,0);
  assert.equal(h.calls.length,12);
  const temp=mkdtempSync(join(tmpdir(),'apps-media-large-'));
  try{
    const index=loadExport(exportFiles(h,temp));
    assert.equal(index.records.length,2400);
    assert.equal(documents(index).size,2400);
  }finally{rmSync(temp,{recursive:true,force:true});}
});

test('export is strict, equivalent to Node records, and feeds the existing staging planner',async()=>{
  const h=harness({[rootId]:{files:[entry('first',rootId,{videoMediaMetadata:{durationMillis:'72125'}}),entry('second',rootId)]}});
  h.api.startScan();
  h.api.resumeScan();
  const temp=mkdtempSync(join(tmpdir(),'apps-media-'));
  try{
    const path=exportFiles(h,temp);
    const manifest=JSON.parse(readFileSync(path,'utf8'));
    const index=loadExport(path);
    assert.deepEqual(index.records[0],mediaRecord(entry('first',rootId,{videoMediaMetadata:{durationMillis:'72125'}}),
      {id:rootId,path:'Synthetic root'},index.indexedAt));
    assert.equal(index.records[1].durationSeconds,undefined);
    const plan=await buildMediaPlan(index,'ssg-operate-v2-staging',[{key:'mediaLibrary/legacy',hash:'a'.repeat(64),
      fields:{link:{stringValue:'https://drive.google.com/file/d/first/view'}}}]);
    assert.deepEqual(plan.create.map(row=>row.key),['mediaLibrary/second']);
    assert.equal(plan.aliasCollisions[0].destinationKey,'mediaLibrary/legacy');
    const out=join(temp,'index.json');
    execFileSync(process.execPath,['staging/drive-apps-script/convert.mjs','convert',path,out]);
    assert.equal(digest(JSON.parse(readFileSync(out,'utf8'))),digest(index));
    writeFileSync(path,JSON.stringify({...manifest,complete:false}));
    assert.throws(()=>loadExport(path),/completed/);
    writeFileSync(path,JSON.stringify(manifest));
    const shardPath=join(temp,manifest.shards[0].name);
    const shard=JSON.parse(readFileSync(shardPath,'utf8'));
    writeFileSync(shardPath,JSON.stringify({...shard,root:'tampered'}));
    assert.throws(()=>loadExport(path),/checksum/);
    shard.records[1]=shard.records[0];
    const raw=JSON.stringify(shard);
    writeFileSync(shardPath,raw);
    manifest.shards[0].sha256=hash(raw);
    const checkpointPath=join(temp,'checkpoint.json');
    const state=JSON.parse(readFileSync(checkpointPath,'utf8'));
    const checkpoint=JSON.stringify({...state,shards:manifest.shards});
    writeFileSync(checkpointPath,checkpoint);
    manifest.checkpoint.sha256=hash(checkpoint);
    writeFileSync(path,JSON.stringify(manifest));
    assert.throws(()=>loadExport(path),/duplicate/);
  }finally{rmSync(temp,{recursive:true,force:true});}
});


test('refresh comparison reports moved, renamed and unseen IDs without proposing deletions',()=>{
  const old=harness({[rootId]:{files:[entry('moved',rootId),entry('gone',rootId)]}});
  const next=harness({[rootId]:{files:[directory('new-folder',rootId),entry('added',rootId)]},
    'new-folder':{files:[entry('moved','new-folder',{name:'Synthetic renamed'})]}});
  const dirs=[mkdtempSync(join(tmpdir(),'apps-media-old-')),mkdtempSync(join(tmpdir(),'apps-media-refresh-'))];
  try{
    for(const h of [old,next]){h.api.startScan();h.api.resumeScan();}
    const paths=[exportFiles(old,dirs[0]),exportFiles(next,dirs[1])];
    const report=join(dirs[1],'changes.json');
    execFileSync(process.execPath,['staging/drive-apps-script/convert.mjs','changes',...paths,report]);
    const changes=JSON.parse(readFileSync(report,'utf8'));
    assert.deepEqual(changes,{added:['added'],updated:[{id:'moved',moved:true,renamed:true}],
      unobserved:['gone'],unavailableFolders:0});
  }finally{for(const dir of dirs)rmSync(dir,{recursive:true,force:true});}
});
