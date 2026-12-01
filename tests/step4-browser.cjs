const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdirSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const {performance}=require('node:perf_hooks');
const {chromium}=require('playwright');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {doc,setDoc}=require('firebase/firestore');
require('../live-model.js');
const worker='http://127.0.0.1:8787/';

const base='http://127.0.0.1:8764/';
const fixtureId=crypto.randomUUID().slice(0,8);
const passphrase='Synthetic-emulator-password-4';
const program='sequence-'+fixtureId, flow='flow-'+fixtureId;
const output=process.env.SSG_STEP4_OUTPUT||'/tmp/ssg-step4-evidence';
mkdirSync(output,{recursive:true});
const sdk={};
for(const name of ['app','auth','firestore']){
  const filename='firebase-'+name+'-compat.js';
  sdk[filename]=execFileSync('curl',['-fsS','--max-time','30','https://www.gstatic.com/firebasejs/11.10.0/'+filename]);
}
async function signUp(label){
  const email=fixtureId+'-'+label+'@example.invalid';
  const response=await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:passphrase,returnSecureToken:true})
  });
  const result=await response.json();
  assert(response.ok,JSON.stringify(result.error));
  return {email,uid:result.localId,token:result.idToken};
}
const editorUrl=id=>base+'?guideId='+id;
const promptUrl=id=>base+'?mode=display&guideId='+id;
const editorStatus=page=>page.locator('#guideLiveStatus');
const programText=page=>page.locator('#displayZoomContent');
const waiting=(locator,text)=>locator.filter({hasText:text}).waitFor({timeout:15000});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const notes=(page,index=0)=>page.locator('.seq-unified-input').nth(index);
const title=(page,index=0)=>page.locator('.seq-title').nth(index);
const screenshot=(page,name)=>page.screenshot({path:join(output,name+'.png')});
const metrics={project:'demo-ssg-step4',passed:[],failed:[],latencyMs:[]};
const caseRun=async(name,run)=>{
  try{await run();metrics.passed.push(name);console.log('PASS',name);}
  catch(error){metrics.failed.push({name,error:error.message});console.error('FAIL',name,error.message);throw error;}
};

(async()=>{
  const env=await initializeTestEnvironment({projectId:'demo-ssg-step4',firestore:{host:'127.0.0.1',port:8187}});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const [alice,bob,carol,viewer]=await Promise.all(['alice','bob','carol','viewer'].map(signUp));
  const flowRecord={id:flow,title:'Guide Engine Test',formalStart:'9:00 AM',type:'PROGRAM_FLOW',sections:[],
    standaloneItems:[{id:'opening',number:'1',title:'Opening cue',trt:'1:00'},{id:'end',number:'2',title:'Closing cue',trt:'1:00'}]};
  const sequenceRecord={id:program,title:'Engine Test',type:'PROGRAM_SEQUENCE',sections:[{id:'takes',items:
    Array.from({length:22},(_,i)=>({id:'take-'+i,number:String(i),title:'CUE '+i,notes:'ORIGINAL '+i}))}]};
  await env.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();
    for(const account of [alice,bob,carol])await setDoc(doc(db,'users',account.uid),{role:'officer'});
    for(const record of [flowRecord,sequenceRecord])await setDoc(doc(db,'guides',record.id),record);
  });
  const contexts=[];
  async function open(account,url,clockSkew=0){
    const context=await browser.newContext({viewport:{width:1280,height:800}});
    contexts.push(context);
    await context.addInitScript(skew=>{
      window.SSG_STEP4_EMULATOR=true;
      if(skew){const actual=Date.now.bind(Date);Date.now=()=>actual()+skew;}
      if(window.top===window&&location.origin==='http://127.0.0.1:8764'&&sessionStorage.getItem('synthetic-offline'))Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});
    },clockSkew);
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='127.0.0.1'&&['8764','8187','9199','8787'].includes(url.port))return route.continue();
      const name=url.pathname.split('/').at(-1);
      if(url.hostname==='www.gstatic.com'&&sdk[name])return route.fulfill({contentType:'application/javascript',body:sdk[name]});
      return route.fulfill({status:200,body:''});
    });
    const page=await context.newPage();
    page.on('pageerror',error=>console.error('Browser error',error.stack?.split('\n').slice(0,5).join('\n')||error.message));
    page.on('console',message=>{if(message.text().startsWith('Live write rejected:'))console.error(message.text());});
    await page.goto(base);
    await page.getByRole('button',{name:'Continue with Google'}).waitFor();
    await page.evaluate(({email,password})=>firebase.auth().signInWithEmailAndPassword(email,password).then(()=>null),
      {email:account.email,password:passphrase});
    await page.goto(url);
    return page;
  }
  async function offline(page){
    await page.evaluate(async()=>{
      sessionStorage.setItem('synthetic-offline','yes');
      Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});
      await firebase.firestore().disableNetwork();
      dispatchEvent(new Event('offline'));
    });
  }
  async function online(page){
    await page.evaluate(async()=>{
      sessionStorage.removeItem('synthetic-offline');
      Object.defineProperty(navigator,'onLine',{get:()=>true,configurable:true});
      await firebase.firestore().enableNetwork();
      dispatchEvent(new Event('online'));
    });
  }
  const a=await open(alice,editorUrl(program));
  const b=await open(bob,promptUrl(program));
  const c=await open(carol,editorUrl(program));
  try{
    await caseRun('Independent accounts and unsaved sequence text',async()=>{
      await waiting(editorStatus(a),'Live');
      await waiting(editorStatus(c),'Live');
      assert.equal(await a.evaluate(()=>firebase.auth().currentUser.uid),alice.uid);
      assert.equal(await b.evaluate(()=>firebase.auth().currentUser.uid),bob.uid);
      assert.notEqual(a.context(),b.context());
      await a.evaluate(()=>{
        const original=SSGFirebase.live.commit;
        SSGFirebase.live.commit=async(...args)=>{
          await new Promise(resolve=>{window.releasePendingBatch=resolve;});
          SSGFirebase.live.commit=original;
          return original(...args);
        };
      });
      await notes(a).fill('new https://example.invalid/Case');
      await waiting(editorStatus(a),'Syncing');
      await a.waitForFunction(()=>typeof window.releasePendingBatch==='function');
      await screenshot(a,'pending-editor');
      await a.evaluate(()=>window.releasePendingBatch());
      await waiting(programText(b),'NEW https://example.invalid/Case');
      await c.waitForFunction(()=>document.querySelector('.seq-unified-input')?.value.includes('NEW '));
      await screenshot(a,'sequence-officer-editor');
      await screenshot(b,'sequence-remote-prompter');
      await notes(a).fill('revised line');
      await waiting(programText(b),'REVISED LINE');
      await notes(a).fill('');
      await b.waitForFunction(()=>!document.querySelector('#displayZoomContent').textContent.includes('REVISED LINE'));
    });
    await caseRun('Concurrent different fields and recoverable same-field conflict',async()=>{
      await waiting(editorStatus(a),'Live');await waiting(editorStatus(c),'Live');
      await Promise.all([notes(a,1).fill('A DIFFERENT FIELD'),title(c,1).fill('C DIFFERENT FIELD')]);
      await waiting(programText(b),'A DIFFERENT FIELD');
      await waiting(programText(b),'C DIFFERENT FIELD');
      await Promise.all([notes(a,2).fill('A DIFFERENT TAKE'),notes(c,3).fill('C DIFFERENT TAKE')]);
      await waiting(programText(b),'A DIFFERENT TAKE');
      await waiting(programText(b),'C DIFFERENT TAKE');
      await waiting(editorStatus(a),'Live');await waiting(editorStatus(c),'Live');
      await offline(a);
      await notes(a).fill('OFFLINE CONFLICT COPY');
      await notes(c).fill('REMOTE WINS');
      await waiting(programText(b),'REMOTE WINS');
      await online(a);
      await waiting(editorStatus(a),'Conflict');
      assert((await a.evaluate(()=>JSON.stringify(liveEditors.get(state.guide.id).connection.recovery()))).includes('OFFLINE CONFLICT COPY'));
      await editorStatus(a).scrollIntoViewIfNeeded();
      await screenshot(a,'recoverable-conflict');
      a.once('dialog',dialog=>dialog.accept());
      await a.getByRole('button',{name:'Discard conflict'}).click();
      await waiting(editorStatus(a),'Live');
    });
    await caseRun('Offline editor reload, durable recovery, and display reconnect',async()=>{
      await waiting(editorStatus(a),'Live');
      await offline(a);
      await waiting(editorStatus(a),'Offline');
      await notes(a,4).fill('DURABLE ACROSS RELOAD');
      await editorStatus(a).scrollIntoViewIfNeeded();
      await screenshot(a,'offline-editor');
      await sleep(400);
      await a.reload();
      await a.waitForFunction(()=>document.querySelectorAll('.seq-unified-input')[4]?.value==='DURABLE ACROSS RELOAD');
      const editorReconnecting=performance.now();
      await online(a);
      await waiting(programText(b),'DURABLE ACROSS RELOAD');
      metrics.editorReconnectMs=Math.round(performance.now()-editorReconnecting);
      await waiting(editorStatus(a),'Live');
      await screenshot(a,'reconnected-editor');
      await offline(b);
      await notes(a,5).fill('LATEST AFTER DISPLAY DISCONNECT');
      await waiting(editorStatus(a),'Live');
      const displayReconnecting=performance.now();
      await online(b);
      await waiting(programText(b),'LATEST AFTER DISPLAY DISCONNECT');
      metrics.displayReconnectMs=Math.round(performance.now()-displayReconnecting);
    });
    await caseRun('Late join, reading anchor, fullscreen, and shared TRT',async()=>{
      const late=await open(carol,promptUrl(program),180000);
      await waiting(programText(late),'LATEST AFTER DISPLAY DISCONNECT');
      await b.getByRole('button',{name:'Fullscreen',exact:true}).click();
      const anchorBefore=await b.evaluate(()=>{
        const target=document.querySelector('[data-item-id="take-10"]');
        target.scrollIntoView({block:'start'});
        window.anchorTest=target;
        return target.getBoundingClientRect().top;
      });
      await notes(a).fill('MORE CONTENT ABOVE THE ANCHOR\n'+Array(12).fill('EXTRA CONTENT').join('\n'));
      await waiting(programText(b),'MORE CONTENT ABOVE THE ANCHOR');
      const after=await b.evaluate(()=>[
        document.fullscreenElement!==null,
        window.anchorTest===document.querySelector('[data-item-id="take-10"]'),
        window.anchorTest.getBoundingClientRect().top
      ]);
      assert(after[0]&&after[1]);assert(Math.abs(after[2]-anchorBefore)<4);
      assert.equal(await b.locator('#productionTrt').innerText(),'—');
      await Promise.all([a.evaluate(id=>SSGFirebase.live.start(id),program),c.evaluate(id=>SSGFirebase.live.start(id),program)]);
      await b.waitForFunction(()=>/^\d{2}:\d{2}:\d{2}$/.test(document.querySelector('#productionTrt').textContent));
      await late.waitForFunction(()=>/^\d{2}:\d{2}:\d{2}$/.test(document.querySelector('#productionTrt').textContent));
      const started=await b.evaluate(()=>displayState.guide.programStartedAt);
      await late.reload();
      await late.waitForFunction(expected=>displayState.guide?.programStartedAt===expected,started);
      const elapsed=value=>value.split(':').reduce((seconds,part)=>seconds*60+Number(part),0);
      assert(Math.abs(elapsed(await b.locator('#productionTrt').innerText())-elapsed(await late.locator('#productionTrt').innerText()))<=2);
      await screenshot(b,'fullscreen-shared-trt');
      await screenshot(late,'late-join-shared-trt');
      await late.close();
    });
    await caseRun('Guide edits reach remote prompter and unapproved Onsite viewer',async()=>{
      const guideEditor=await open(alice,editorUrl(flow));
      const guidePrompt=await open(bob,promptUrl(flow));
      const onsite=await open(viewer,base);
      await waiting(editorStatus(guideEditor),'Live');
      await onsite.locator('#savedGuideList').waitFor();
      await onsite.getByRole('button',{name:'Onsite Tech View',exact:true}).first().click();
      await onsite.getByLabel('Select Program Flow').selectOption(flow);
      await waiting(onsite.locator('.tech-table'),'Opening cue');
      await guideEditor.locator('.item-title').first().fill('Revised opener');
      await guideEditor.locator('.item-trt-input').first().fill('02:10');
      await guideEditor.getByText('Links, colors and production notes').first().click();
      await guideEditor.locator('.item-notes').first().fill('Lighting cue');
      await guideEditor.locator('.item-color').first().fill('#34256a');
      await guideEditor.locator('.item-number').first().fill('');
      await guideEditor.getByRole('button',{name:'Add Section',exact:true}).click();
      await guideEditor.locator('.sec-title').first().fill('New Staff Section');
      await guideEditor.locator('.item-card').first().getByLabel('Move item to').selectOption({label:'New Staff Section'});
      await waiting(programText(guidePrompt),'Lighting cue');
      const table=onsite.locator('.tech-table');
      await waiting(table,'New Staff Section');
      await waiting(table,'Revised opener');
      await onsite.waitForFunction(()=>{
        const text=document.querySelector('.tech-table')?.innerText||'';
        return text.includes('Lighting cue')&&text.indexOf('Closing cue')>=0&&text.indexOf('Closing cue')<text.indexOf('Revised opener');
      });
      assert((await table.innerText()).includes('02:10'));
      await screenshot(onsite,'onsite-remote-guide');
      await Promise.all([guideEditor.close(),guidePrompt.close(),onsite.close()]);
    });
    await caseRun('Checkpoint response race and program switching with pending edits',async()=>{
      await a.evaluate(()=>{
        const checkpoint=SSGFirebase.live.checkpoint;
        SSGFirebase.live.checkpoint=async(...args)=>{
          const saved=await checkpoint(...args);
          window.checkpointCommitted=true;
          await new Promise(resolve=>{window.releaseCheckpoint=resolve;});
          return saved;
        };
      });
      await a.getByRole('button',{name:'Save Sequence',exact:true}).click();
      await a.waitForFunction(()=>window.checkpointCommitted===true);
      await notes(a,7).fill('TYPED AFTER CHECKPOINT');
      await waiting(programText(b),'TYPED AFTER CHECKPOINT');
      await a.evaluate(()=>window.releaseCheckpoint());
      assert.equal(await notes(a,7).inputValue(),'TYPED AFTER CHECKPOINT');
      await notes(a,8).fill('SEQUENCE BEFORE SWITCH');
      await a.evaluate(id=>editGuide(id),flow);
      await a.locator('#gTitle').waitFor();
      await waiting(programText(b),'SEQUENCE BEFORE SWITCH');
      assert.equal(await a.locator('#gTitle').inputValue(),'Guide Engine Test');
      await a.evaluate(id=>editGuide(id),program);
      await waiting(editorStatus(a),'Live');
      assert.equal(await notes(a,8).inputValue(),'SEQUENCE BEFORE SWITCH');
    });
    const eventSeconds=Number(process.env.SSG_STEP4_EVENT_SECONDS||0);
    await caseRun(eventSeconds?'Representative event workload':process.env.SSG_STEP4_QUICK?'Quick remote latency sample':'Sustained editing for 60 seconds with remote latency measurements',async()=>{
      const repetitions=eventSeconds?eventSeconds*10:process.env.SSG_STEP4_QUICK?24:660;
      const duration=eventSeconds?eventSeconds*1000:process.env.SSG_STEP4_QUICK?2500:61000;
      const field=SSGLiveModel.fieldKey(['item','take-6','notes']);
      async function stats(){
        const response=await fetch(worker+'programs/'+program+'/metrics',{headers:{Authorization:'Bearer '+bob.token}});
        assert.equal(response.status,200);
        return response.json();
      }
      const listeners=[];
      const listenersReady=[];
      const observers=eventSeconds?2:process.env.SSG_STEP4_QUICK?0:17;
      for(let index=0;index<observers;index++){
        const reading={deliveries:0,revision:0,callbacks:0,initialDocs:0,bytes:0};
        let ready,reject;
        listenersReady.push(new Promise((resolve,fail)=>{ready=resolve;reject=fail;}));
        const ws=new WebSocket('ws://127.0.0.1:8787/programs/'+program+'/socket',['ssg-live-v1',bob.token]);
        ws.addEventListener('error',()=>reject(Error('Observer socket rejected')));
        ws.addEventListener('message',event=>{
          const message=JSON.parse(event.data);
          reading.callbacks++;
          reading.bytes+=Buffer.byteLength(event.data);
          if(message.type==='snapshot'){
            reading.revision=message.state.revision;
            reading.notes=message.state.fields[field]?.value;
            reading.initialDocs++;
            ready();
          }else if(message.type==='delta'){
            assert.equal(message.revision,reading.revision+1);
            reading.revision=message.revision;
            if(message.fields?.[field])reading.notes=message.fields[field].value;
            reading.deliveries++;
          }
        });
        reading.close=()=>ws.close();
        listeners.push(reading);
      }
      await Promise.race([Promise.all(listenersReady),sleep(12000).then(()=>assert(listeners.every(entry=>entry.revision>0),'Simulated readers did not connect'))]);
      const beforeStats=await stats();
      const initial=performance.now(), sample=[];
      const sampledEvery=eventSeconds?80:process.env.SSG_STEP4_QUICK?6:15;
      let totalInputs=0;
      const finalValue='STRESS '+(repetitions-1);
      for(let i=0;i<repetitions;i++){
        if(eventSeconds&&i%40>=10&&i!==repetitions-1){
          await sleep(Math.max(0,initial+duration*(i+1)/repetitions-performance.now()));
          continue;
        }
        totalInputs++;
        const value='STRESS '+i;
        const sent=performance.now();
        await notes(a,6).fill(value);
        metrics.maxPendingBatches=Math.max(metrics.maxPendingBatches||0,await a.evaluate(()=>liveEditors.get(state.guide.id).connection.pending()));
        if(i%sampledEvery===0||i===repetitions-1)sample.push(b.waitForFunction(minimum=>
          [...document.querySelectorAll('[data-item-id="take-6"] .sequence-display-detail')].some(node=>{
            const match=/^STRESS (\d+)$/.exec(node.textContent);
            return match&&Number(match[1])>=minimum;
          }), i,{timeout:10000}).then(()=>metrics.latencyMs.push(Math.round(performance.now()-sent))).catch(()=>metrics.missedSamples=(metrics.missedSamples||0)+1));
        await sleep(Math.max(0,initial+duration*(i+1)/repetitions-performance.now()));
      }
      await Promise.all(sample);
      await waiting(programText(b),finalValue);
      await waiting(editorStatus(a),'Live');
      await c.waitForFunction(final=>document.querySelectorAll('.seq-unified-input')[6]?.value===final,finalValue);
      assert(metrics.latencyMs.length>=sample.length*.90);
      const state=await stats();
      metrics.runtime=Object.fromEntries(['sqliteReads','sqliteWrites','accepted','received','sent','deltaBytes','checkpoints','sockets'].map(key=>[key,state[key]-beforeStats[key]]));
      metrics.snapshotBytes=state.snapshotBytes;
      metrics.revision=state.revision;
      metrics.stressRevisions=state.revision-beforeStats.revision;
      metrics.editorInputs=totalInputs;
      metrics.inputDutyCycle=totalInputs/repetitions;
      metrics.intendedInputIntervalMs=Math.round(duration/repetitions);
      metrics.durationMs=Math.round(performance.now()-initial);
      const until=performance.now()+8000;
      while(listeners.some(entry=>entry.revision!==state.revision)&&performance.now()<until)await sleep(100);
      assert(listeners.every(entry=>entry.revision===state.revision&&entry.notes===finalValue));
      metrics.concurrentClients=3+listeners.length;
      metrics.observerDeltaMessages=listeners.reduce((sum,entry)=>sum+entry.deliveries,0);
      metrics.observerCallbacks=listeners.reduce((sum,entry)=>sum+entry.callbacks,0);
      metrics.observerInitialSnapshots=listeners.reduce((sum,entry)=>sum+entry.initialDocs,0);
      metrics.observerJsonBytes=listeners.reduce((sum,entry)=>sum+entry.bytes,0);
      for(const entry of listeners)entry.close();
    });
  }finally{
    if(metrics.failed.length){
      for(const [key,page] of Object.entries({a,b,c})){
        const debug=await page.evaluate(()=>({status:document.querySelector('#guideLiveStatus,#displaySyncStatus')?.textContent,
          recoveries:typeof liveEditors==='undefined'?[]:liveEditors.get(state.guide?.id)?.connection.recovery().recoveries.map(x=>Object.keys(x.changes).length)})).catch(()=>null);
        console.error('Fixture state',key,JSON.stringify(debug));
      }
    }
    for(const context of contexts)await context.unrouteAll({behavior:'ignoreErrors'});
    await browser.close();
    await env.cleanup();
    const sorted=[...metrics.latencyMs].sort((a,b)=>a-b), p=fraction=>sorted[Math.max(0,Math.ceil(sorted.length*fraction)-1)];
    if(sorted.length)metrics.summary={count:sorted.length,median:p(.5),p95:p(.95),max:p(1)};
    writeFileSync(join(output,'step4-browser.json'),JSON.stringify(metrics,null,2)+'\n');
    console.log(JSON.stringify(metrics.summary||{}));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
