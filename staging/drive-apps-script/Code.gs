// Standalone private scanner. Only app-created file IDs are used for media-body reads and writes.
const MCGI_ROOT='1-dy-CEXV13n2ELELv6EccoA9OzfmQykG';
const MCGI_FOLDER='application/vnd.google-apps.folder';
const MCGI_SHORTCUT='application/vnd.google-apps.shortcut';
const MCGI_LIMITS={requests:40,records:3000,totalRecords:50000,totalRequests:20000,time:225000,page:200,checkpointPages:8};
const mcgiProps=()=>PropertiesService.getScriptProperties();
const mcgiId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id);

function startScan(){
  mcgiLocked(()=>{
    const props=mcgiProps();
    const old=props.getProperty('scan');
    if(old&&!['completed','cancelled'].includes(mcgiLoad(JSON.parse(old)).status))
      throw Error('Resume or cancel the existing scan first.');
    mcgiDropTriggers();
    props.deleteProperty('auto');
    const folder=Drive.Files.create({name:'Private MCGI metadata '+Utilities.getUuid(),mimeType:MCGI_FOLDER,appProperties:{ssgMediaRole:'output'}},
      null,{fields:'id,shared'});
    if(!mcgiId(folder.id)||folder.shared!==false)throw Error('Could not confirm that the new export folder is private.');
    const state={version:1,root:MCGI_ROOT,indexedAt:new Date().toISOString(),status:'paused',requests:0,
      cursor:0,queue:[],seen:[],unavailable:[],shortcuts:0,skipped:0,unverifiable:0,recordCount:0,shards:[]};
    const checkpoint=mcgiCreate(folder.id,'checkpoint.json',JSON.stringify(state));
    props.setProperty('scan',JSON.stringify({folder:folder.id,checkpoint:checkpoint.id}));
    props.setProperty('control','pause');
    console.log(JSON.stringify(mcgiSummary(state)));
  });
}
function resumeScan(){mcgiRun(true);}
function continueScan(){mcgiRun(false);}
function enableContinuation(){
  mcgiLocked(()=>{
    const state=mcgiLoad(mcgiConfig());
    if(['completed','cancelled','error'].includes(state.status))throw Error('Resolve the scan state before enabling continuation.');
    mcgiProps().setProperty('auto','yes');
    console.log('Continuation enabled. Run resumeScan to start a slice.');
  });
}
function pauseScan(){
  mcgiProps().setProperty('control','pause');
  mcgiDropTriggers();
}
function cancelScan(){
  const props=mcgiProps();
  props.setProperty('control','cancel');
  mcgiDropTriggers();
  // If a slice owns the lock, it observes the cancellation and saves after the current request.
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  try{
    const config=mcgiConfig(), state=mcgiLoad(config);
    if(state.status!=='completed'){
      state.status='cancelled';
      mcgiSave(config,state,[]);
    }
  }finally{lock.releaseLock();}
}
function progress(){
  const state=mcgiLoad(mcgiConfig());
  console.log(JSON.stringify({...mcgiSummary(state),control:mcgiProps().getProperty('control')}));
}

function exportIndex(){
  mcgiLocked(()=>{
    const config=mcgiConfig();
    const raw=mcgiRead(config), state=JSON.parse(raw);
    if(state.status!=='completed'||!state.queue.length||state.cursor!==state.queue.length)
      throw Error('Only a completed scan can be exported.');
    const manifest={version:1,root:MCGI_ROOT,complete:true,
      checkpoint:{name:'checkpoint.json',sha256:mcgiHash(raw)},records:state.recordCount,
      shards:state.shards,unavailableFolders:state.unavailable.length,unverifiableEntries:state.unverifiable};
    const saved=mcgiCreate(config.folder,'manifest-'+Utilities.getUuid()+'.json',JSON.stringify(manifest));
    console.log(JSON.stringify({folder:config.folder,manifest:saved.name,records:state.recordCount,
      unavailableFolders:state.unavailable.length,unverifiableEntries:state.unverifiable}));
  });
}

function mcgiLocked(action){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))throw Error('Another scanner execution holds the lock.');
  try{return action();}finally{lock.releaseLock();}
}
function mcgiConfig(){
  const config=JSON.parse(mcgiProps().getProperty('scan')||'null');
  if(!config||!mcgiId(config.folder)||!mcgiId(config.checkpoint))throw Error('Run startScan first.');
  const folder=Drive.Files.get(config.folder,{fields:'id,shared,trashed,appProperties'});
  if(folder.id!==config.folder||folder.shared!==false||folder.trashed||folder.appProperties?.ssgMediaRole!=='output')throw Error('The output folder must remain private.');
  return config;
}
function mcgiLoad(config){
  const state=JSON.parse(mcgiRead(config));
  if(state.version!==1||state.root!==MCGI_ROOT)throw Error('Invalid scan checkpoint.');
  return state;
}
function mcgiRead(config){
  const id=config.checkpoint;
  if(!mcgiId(id)||id===MCGI_ROOT)throw Error('Invalid checkpoint ID.');
  const file=Drive.Files.get(id,{fields:'id,shared,trashed,parents,appProperties'});
  if(file.id!==id||file.shared!==false||file.trashed||!file.parents?.includes(config.folder)||
    file.appProperties?.ssgMediaRole!=='checkpoint')throw Error('Checkpoint must be a private app-created file.');
  const response=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+id+'?alt=media',{
    headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},followRedirects:false,muteHttpExceptions:true
  });
  if(response.getResponseCode()!==200)throw Error('Could not read the private checkpoint.');
  return response.getContentText('UTF-8');
}
function mcgiBlob(name,text){return Utilities.newBlob(text,'application/json',name);}
function mcgiHash(text){
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,text,Utilities.Charset.UTF_8)
    .map(byte=>((byte+256)%256).toString(16).padStart(2,'0')).join('');
}
function mcgiCreate(folder,name,text){
  if(!mcgiId(folder)||folder===MCGI_ROOT)throw Error('Invalid private output folder.');
  const result=Drive.Files.create({name,parents:[folder],mimeType:'application/json',appProperties:{ssgMediaRole:name==='checkpoint.json'?'checkpoint':'export'}},mcgiBlob(name,text),{fields:'id'});
  if(!mcgiId(result.id))throw Error('Private file creation returned no ID.');
  return {id:result.id,name};
}
function mcgiSave(config,state,records){
  for(let i=0;i<records.length;i+=80){
    const rows=records.slice(i,i+80);
    const name='media-'+String(state.shards.length+1).padStart(6,'0')+'-'+Utilities.getUuid()+'.json';
    const text=JSON.stringify({version:1,root:MCGI_ROOT,records:rows});
    if(mcgiUtf8Length(text)>8*1024*1024)throw Error('Shard byte limit reached.');
    mcgiCreate(config.folder,name,text);
    state.shards.push({name,sha256:mcgiHash(text),count:rows.length});
  }
  const raw=JSON.stringify(state);
  if(mcgiUtf8Length(raw)>32*1024*1024)throw Error('Checkpoint byte limit reached.');
  if(!mcgiId(config.checkpoint)||config.checkpoint===MCGI_ROOT)throw Error('Invalid checkpoint ID.');
  // Shards are immutable. Updating the checkpoint last publishes their references together.
  Drive.Files.update({},config.checkpoint,mcgiBlob('checkpoint.json',raw),{fields:'id'});
}
function mcgiDropTriggers(){
  for(const trigger of ScriptApp.getProjectTriggers()){
    if(trigger.getHandlerFunction()==='continueScan')ScriptApp.deleteTrigger(trigger);
  }
}
function mcgiRun(manual){
  const started=Date.now();
  mcgiLocked(()=>{
    const props=mcgiProps();
    mcgiDropTriggers();
    const config=mcgiConfig(),state=mcgiLoad(config);
    if(['completed','cancelled'].includes(state.status))return;
    if(props.getProperty('control')==='cancel'){
      state.status='cancelled';
      mcgiSave(config,state,[]);
      return;
    }
    if(manual)props.setProperty('control','run');
    if(props.getProperty('control')!=='run')return;
    const flush=records=>mcgiSave(config,state,records);
    try{
      const result=mcgiSlice(state,{now:()=>Date.now(),sleep:ms=>Utilities.sleep(ms),started,control:()=>props.getProperty('control'),
        get:()=>Drive.Files.get(MCGI_ROOT,{fields:'id,name,mimeType,trashed',supportsAllDrives:true}),
        list:params=>Drive.Files.list(params),flush},MCGI_LIMITS);
      console.log(JSON.stringify(mcgiSummary(state)));
      if(result==='yielded'&&props.getProperty('auto')==='yes'&&props.getProperty('control')==='run'){
        ScriptApp.newTrigger('continueScan').timeBased().after(60000).create();
        if(props.getProperty('control')!=='run')mcgiDropTriggers();
      }
    }catch(error){
      mcgiDropTriggers();
      props.deleteProperty('auto');
      // The last successfully written checkpoint remains resumable on storage failure.
      throw Error(error.publicMessage||'Scan stopped. Review authorization and service quotas, then resume from the private checkpoint.');
    }
  });
}

function mcgiSummary(state){
  return {status:state.status,complete:state.status==='completed',requests:state.requests,folders:state.queue.length,
    processedFolders:state.cursor,records:state.recordCount,unavailableFolders:state.unavailable.length,
    skippedShortcuts:state.shortcuts,skippedAssets:state.skipped,unverifiableEntries:state.unverifiable};
}

function mcgiSlice(state,api,limits){
  const seen=new Set(state.seen),pending=[];
  let requests=0,discovered=0,pages=0;
  const remaining=()=>limits.time-(api.now()-api.started);
  function save(){api.flush(pending);pending.length=0;pages=0;}
  function outcome(){
    const control=api.control();
    if(control==='cancel')return 'cancelled';
    if(control!=='run')return 'paused';
    if(requests>=limits.requests||discovered>=limits.records||remaining()<15000)return 'yielded';
    if(state.requests>=limits.totalRequests||state.seen.length-1>=limits.totalRecords)return 'error';
    return null;
  }
  function call(fn,hasToken){
    for(let attempt=0;attempt<4;attempt++){
      const stop=outcome();
      if(stop)return {stop};
      requests++;
      state.requests++;
      api.sleep(300);
      try{return fn();}
      catch(error){
        const message=String(error.message||error);
        if(hasToken&&/invalid.*page.?token|page.?token.*expired/i.test(message))return {expired:true};
        const transient=/429|50[0234]|rate.?limit|backend error|service invoked too many times in a short time/i.test(message);
        if(!transient){
          if(/\b40[34]\b|file not found|insufficient (?:file )?permissions|forbidden/i.test(message))return {unavailable:true};
          return {stop:'error'};
        }
        const delay=1000*2**attempt;
        if(remaining()<delay+15000)return {stop:'yielded'};
        if(attempt<3)api.sleep(delay);
      }
    }
    return {stop:'error'};
  }
  function finish(status){
    state.status=status;
    save();
    if(status==='error'){
      const error=Error();
      error.publicMessage='Scan stopped on a terminal Drive error or total ceiling. Review access and quotas before resuming.';
      throw error;
    }
    return status;
  }
  if(!state.queue.length){
    const root=call(api.get,false);
    if(root.stop)return finish(root.stop);
    if(root.id!==MCGI_ROOT||root.mimeType!==MCGI_FOLDER||root.trashed||!root.name)return finish('error');
    state.queue.push({id:MCGI_ROOT,path:root.name});
    state.seen.push(MCGI_ROOT);
    seen.add(MCGI_ROOT);
  }
  while(state.cursor<state.queue.length){
    const parent=state.queue[state.cursor];
    if(!mcgiId(parent.id))return finish('error');
    const size=Math.min(limits.page,limits.records-discovered,limits.totalRecords-state.seen.length+1);
    const page=call(()=>api.list({
      q:"'"+parent.id+"' in parents and trashed = false",supportsAllDrives:true,includeItemsFromAllDrives:true,
      pageSize:size,
      fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,parents,webViewLink,modifiedTime,size,videoMediaMetadata(durationMillis))',
      ...(parent.token?{pageToken:parent.token}:{})
    }),Boolean(parent.token));
    if(page.stop)return finish(page.stop);
    if(page.expired){delete parent.token;continue;}
    if(page.unavailable){
      if(parent.id===MCGI_ROOT)return finish('error');
      state.unavailable.push(parent.id);
    }else{
      if(page.incompleteSearch||!Array.isArray(page.files)||page.files.length>size||page.nextPageToken&&page.nextPageToken===parent.token)
        return finish('error');
      for(const file of page.files){
        if(!mcgiId(file.id)||!Array.isArray(file.parents)||!file.parents.includes(parent.id)){
          state.unverifiable++;
          continue;
        }
        if(seen.has(file.id))continue;
        seen.add(file.id);
        state.seen.push(file.id);
        discovered++;
        if(file.mimeType===MCGI_FOLDER)state.queue.push({id:file.id,path:parent.path+'/'+(file.name||'')});
        else if(file.mimeType===MCGI_SHORTCUT)state.shortcuts++;
        else{
          const row=mcgiRecord(file,parent,state.indexedAt);
          if(row){pending.push(row);state.recordCount++;}
          else state.skipped++;
        }
      }
    }
    if(page.nextPageToken)parent.token=page.nextPageToken;
    else{delete parent.token;state.cursor++;}
    if(++pages>=limits.checkpointPages){state.status='yielded';save();}
  }
  return finish('completed');
}

function mcgiUtf8Length(text){
  let length=0;
  for(const ch of text){
    const cp=ch.codePointAt(0);
    length+=cp<=127?1:cp<=2047?2:cp<=65535?3:4;
  }
  return length;
}

function mcgiRecord(file,parent,indexedAt){
  const mimeType=file.mimeType||'',name=file.name,link=file.webViewLink;
  const kind=/^(video|audio|image)\//.test(mimeType)?mimeType.split('/')[0]:
    /^application\/(?:pdf|msword|vnd\.openxmlformats-officedocument\.|vnd\.google-apps\.(?:document|spreadsheet|presentation)$)/.test(mimeType)||mimeType==='text/plain'?'document':null;
  if(!kind||typeof name!=='string'||!name||typeof link!=='string'||
    !/^https:\/\/(?:drive|docs)\.google\.com(?:[/?#]|$)/.test(link)||/[\s\\]/.test(link))return null;
  const searchText=(name+' '+parent.path).toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'')
    .replace(/[^\p{L}\p{N}\s'-]/gu,' ').replace(/\s+/g,' ').trim().slice(0,8000);
  const searchTerms=[...new Set(searchText.split(' ').flatMap(term=>[term,...term.split(/[-']/)])
    .filter(term=>term.length>1&&mcgiUtf8Length(term)<=256))].slice(0,200);
  const millis=Number(file.videoMediaMetadata?.durationMillis);
  return {driveFileId:file.id,name,title:name,mimeType,mediaType:mimeType,url:link,link,
    parentFolderId:parent.id,folder:parent.path,kind,source:'google-drive:'+MCGI_ROOT,indexedAt,searchText,searchTerms,
    ...(typeof file.modifiedTime==='string'&&file.modifiedTime?{modified:file.modifiedTime,modifiedTime:file.modifiedTime}:{}),
    ...(typeof file.size==='string'&&/^\d+$/.test(file.size)?{sizeBytes:file.size}:{}),
    ...(kind==='video'&&Number.isSafeInteger(millis)&&millis>0?{durationMillis:millis,durationSeconds:millis/1000}:{})};
}
