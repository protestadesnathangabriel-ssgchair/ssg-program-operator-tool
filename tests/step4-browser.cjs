const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdirSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const {performance}=require('node:perf_hooks');
const {chromium}=require('playwright');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc}=require('firebase/firestore');
require('../live-model.js');
const {libraryFixtures}=require('../staging/library-fixtures.mjs');
const worker='http://127.0.0.1:8787/';

const base='http://127.0.0.1:8764/';
const appBase=(process.env.SSG_MOBILE_BASELINE||process.env.SSG_CRITICAL_BASELINE)?base+'.mobile-profile-baseline/':base;
const fixtureId=crypto.randomUUID().slice(0,8);
const passphrase='Synthetic-emulator-password-4';
const program='sequence-'+fixtureId, flow='flow-'+fixtureId;
const recoveryFlow='recovery-flow-'+fixtureId, longFlow='long-flow-'+fixtureId;
const libraryFlow='library-flow-'+fixtureId, librarySequence='library-sequence-'+fixtureId;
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
const editorUrl=id=>appBase+'?guideId='+id;
const promptUrl=id=>appBase+'?mode=display&guideId='+id;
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
    Array.from({length:72},(_,i)=>({id:'take-'+i,number:String(i),title:'CUE '+i,notes:'ORIGINAL '+i+(i>=22?'\n'+('TECH CUE / CAMERA READY / STANDBY NEXT INPUT\n').repeat(22):'')}))}]};
  await env.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();
    for(const account of [alice,bob,carol])await setDoc(doc(db,'users',account.uid),{role:'officer'});
    const populatedGuide={...flowRecord,id:recoveryFlow,sections:[{id:'populated',title:'Existing Section',items:[
      {id:'existing-nested',title:'Existing Nested Cue'}
    ]}],standaloneItems:[{...flowRecord.standaloneItems[0],media:'Synthetic Legacy Film',
      mediaUrl:base+'video-backgrounds/Sky.mp4',link:base+'video-backgrounds/Sky.mp4',_manualTrt:false},
      {...flowRecord.standaloneItems[1],media:'Synthetic independent selection',mediaUrl:base+'video-backgrounds/Sky.mp4',
        link:base+'video-backgrounds/Sky.mp4?independent',_manualTrt:true}]};
    const guideItem=i=>({id:'row-'+i,number:String(i+1),title:'Cue '+i,trt:'1:00',_manualTrt:false,
      notes:'Original '+i+(i>=22?'\n'+('Technical cue / standby next input\n').repeat(22):'')});
    const longGuide={...flowRecord,id:longFlow,entryOrder:[
      ...Array.from({length:12},(_,i)=>'item:row-'+i),...Array.from({length:6},(_,i)=>'section:section-'+i)
    ],standaloneItems:Array.from({length:12},(_,i)=>guideItem(i)),
      sections:Array.from({length:6},(_,i)=>({id:'section-'+i,title:'Segment '+i,items:
        Array.from({length:10},(_,j)=>guideItem(12+i*10+j))}))};
    for(const record of [flowRecord,sequenceRecord,populatedGuide,longGuide])await setDoc(doc(db,'guides',record.id),record);
  });
  if(process.env.SSG_STEP4_LIBRARY)await env.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();
    for(const [path,record] of Object.entries(libraryFixtures(base.slice(0,-1))))await setDoc(doc(db,path),record);
    await setDoc(doc(db,'songLibrary','legacy-'+fixtureId),{name:'Café Legacy Song',
      searchTerms:['café','legacy'],url:base+'video-backgrounds/Sky.mp4',mimeType:'video/mp4',trt:'1:35'});
    await setDoc(doc(db,'songLibrary','trusted-clock-'+fixtureId),{title:'Synthetic Trusted Clock '+fixtureId,
      link:'https://drive.google.com/file/d/synthetic/view',searchTerms:['synthetic','trusted','clock'],duration:'1:35'});
    await setDoc(doc(db,'songLibrary','historical-'+fixtureId),{title:'Synthetic Historical Restricted '+fixtureId,
      link:'https://drive.google.com/file/d/synthetic-no-duration/view',searchTerms:['synthetic','historical','restricted']});
    await setDoc(doc(db,'lyricsLibrary','legacy-'+fixtureId),{name:'Piñata Legacy Lyrics',
      searchTerms:['piñata','legacy'],content:'SYNTHETIC LEGACY VERSE',version:'Legacy test'});
    await setDoc(doc(db,'guides',libraryFlow),{...flowRecord,id:libraryFlow,
      standaloneItems:flowRecord.standaloneItems.map(item=>({...item,_manualTrt:false}))});
    await setDoc(doc(db,'guides',librarySequence),{...sequenceRecord,id:librarySequence,
      sections:[{id:'takes',items:sequenceRecord.sections[0].items.slice(0,2)}]});
  });
  const contexts=[],stopObservers=[];
  metrics.browserHttp={firestore:0,auth:0,worker:0};
  async function open(account,url,clockSkew=0,mobile=false){
    const context=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}: {viewport:{width:1280,height:800}});
    contexts.push(context);
    await context.addInitScript(skew=>{
      window.SSG_STEP4_EMULATOR=true;
      if(skew){const actual=Date.now.bind(Date);Date.now=()=>actual()+skew;}
      if(window.top===window&&location.origin==='http://127.0.0.1:8764'&&sessionStorage.getItem('synthetic-offline'))Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});
    },clockSkew);
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='127.0.0.1'&&['8764','8187','9199','8787'].includes(url.port)){
        const service={'8187':'firestore','9199':'auth','8787':'worker'}[url.port];
        if(service)metrics.browserHttp[service]++;
        return route.continue();
      }
      const name=url.pathname.split('/').at(-1);
      if(url.hostname==='www.gstatic.com'&&sdk[name])return route.fulfill({contentType:'application/javascript',body:sdk[name]});
      return route.fulfill({status:200,body:''});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(18000);
    page.on('pageerror',error=>console.error('Browser error',error.stack?.split('\n').slice(0,5).join('\n')||error.message));
    page.on('console',message=>{if(message.text().startsWith('Live write rejected:'))console.error(message.text());});
    await page.goto(appBase);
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
  const populatedGuideRegression=()=>caseRun('Populated Guide media clear and new rows survive delayed transport, reconnect and checkpoint',async()=>{
      const owner=await open(alice,editorUrl(recoveryFlow));
      const peer=await open(bob,editorUrl(recoveryFlow));
      const display=await open(carol,promptUrl(recoveryFlow));
      await waiting(editorStatus(owner),'Live');
      await waiting(editorStatus(peer),'Live');
      await owner.getByRole('button',{name:'Save Guide',exact:true}).click();
      await waiting(owner.locator('#guideSaveStatus'),'Saved');
      await owner.evaluate(()=>{
        const api=SSGFirebase.live;
        const commit=api.commit.bind(api);
        const wait=new Promise(resolve=>{window.releaseGuideTransport=resolve;});
        api.commit=async(...args)=>{await wait;return commit(...args);};
      });
      const existing=owner.locator('[data-item-id="opening"]');
      if(process.env.SSG_CRITICAL_BASELINE){
        await existing.locator('.item-song-search').fill('');
        await owner.locator('#gTitle').focus();
        assert.equal(await existing.getAttribute('data-media-url'),'','clearing Guide search must clear the selected media');
      }
      await existing.getByRole('button',{name:'Clear selected media'}).click();
      assert.equal(await existing.locator('.item-song-search').inputValue(),'');
      assert.equal(await existing.getAttribute('data-media-url'),'');
      assert.equal(await existing.locator('.item-link').inputValue(),'');
      await owner.locator('[data-item-id="end"]').getByRole('button',{name:'Clear selected media'}).click();
      await owner.getByRole('button',{name:'Add Item',exact:true}).click();
      await owner.locator('.standalone-item-card .item-title').last().fill('Standalone addition');
      await owner.getByRole('button',{name:'Add Section',exact:true}).click();
      await owner.locator('.sec-title').last().fill('Added Section');
      await owner.getByRole('button',{name:'Add Item to Section',exact:true}).last().click();
      await owner.locator('.section-card').last().locator('.item-title').fill('Nested addition');
      await peer.locator('#gTitle').fill('Populated peer revision');
      await peer.locator('#gTitle').evaluate(node=>{window.nativeGuideTitle=node;});
      await waiting(programText(display),'Populated peer revision');
      const check=async page=>{
        assert.equal(await page.locator('[data-item-id="opening"] .item-song-search').inputValue(),'');
        assert.equal(await page.locator('[data-item-id="opening"]').getAttribute('data-media-url'),'');
        assert.equal(await page.locator('[data-item-id="opening"] .item-link').inputValue(),'');
        const independent=page.locator('[data-item-id="end"]');
        assert.equal(await independent.getAttribute('data-media-url'),'');
        assert.equal(await independent.locator('.item-link').inputValue(),base+'video-backgrounds/Sky.mp4?independent');
        assert.equal(await independent.locator('.item-trt-input').inputValue(),'1:00');
        assert.deepEqual(await page.locator('.standalone-item-card .item-title').evaluateAll(nodes=>nodes.map(node=>node.value)),
          ['Opening cue','Closing cue','Standalone addition']);
        assert.equal(await page.locator('.sec-title').last().inputValue(),'Added Section');
        assert.equal(await page.locator('.section-card').last().locator('.item-title').inputValue(),'Nested addition');
      };
      await check(owner);
      await offline(owner);
      await owner.evaluate(()=>window.releaseGuideTransport());
      await check(owner);
      await online(owner);
      await waiting(editorStatus(owner),'Live');
      await check(owner);
      await waiting(programText(display),'Standalone addition');
      await waiting(programText(display),'Nested addition');
      assert(await peer.locator('#gTitle').evaluate(node=>node===window.nativeGuideTitle&&node===document.activeElement));
      await peer.locator('#gTitle').blur();
      await peer.waitForFunction(()=>document.querySelectorAll('.section-card').length===2);
      await check(peer);
      await owner.getByRole('button',{name:'Save Guide',exact:true}).click();
      await waiting(owner.locator('#guideSaveStatus'),'Saved');
      await owner.reload();
      await waiting(editorStatus(owner),'Live');
      await check(owner);
      await Promise.all([owner.close(),peer.close(),display.close()]);
    });
  if(process.env.SSG_CRITICAL_ONLY){
    try{await populatedGuideRegression();}
    finally{await browser.close();await env.cleanup();}
    return;
  }
  const guideProfile=process.env.SSG_GUIDE_PROFILE==='1';
  const profileProgram=guideProfile?longFlow:program;
  const a=await open(alice,editorUrl(profileProgram),0,Boolean(process.env.SSG_MOBILE_PROFILE));
  const b=await open(bob,promptUrl(profileProgram));
  const c=await open(carol,editorUrl(profileProgram));
  try{
    if(process.env.SSG_MOBILE_PROFILE){
      const phone=a;
      await waiting(editorStatus(phone),'Live');
      const cdp=await phone.context().newCDPSession(phone);
      const selector=guideProfile?'[data-item-id="row-12"] .item-notes':'.sequence-item[data-item-id="take-12"] .seq-unified-input';
      const input=phone.locator(selector);
      if(guideProfile)await phone.locator('[data-item-id="row-12"] summary').click();
      metrics.mobile=[];
      for(const rate of [1,4]){
        await cdp.send('Emulation.setCPUThrottlingRate',{rate});
        await input.fill('');
        await input.focus();
        await phone.evaluate(selector=>{
          const target=document.activeElement;
          window.inputTiming?.stop();
          const events=new AbortController();
          const timing={handlers:[],render:[],tasks:[],target,stop:()=>{events.abort();observer.disconnect();}};
          window.inputTiming=timing;
          const matches=e=>e.target.matches(selector);
          const starts=new WeakMap();
          let beforeInput;
          window.addEventListener('beforeinput',e=>{if(matches(e))beforeInput=performance.now();},{capture:true,signal:events.signal});
          window.addEventListener('input',e=>{
            if(matches(e))starts.set(e,beforeInput??performance.now());
            beforeInput=undefined;
          },{capture:true,signal:events.signal});
          window.addEventListener('input',e=>{
            if(!starts.has(e))return;
            const start=starts.get(e);
            timing.handlers.push(performance.now()-start);
            requestAnimationFrame(()=>timing.render.push(performance.now()-start));
          },{signal:events.signal});
          const observer=new PerformanceObserver(list=>timing.tasks.push(...list.getEntries().map(row=>row.duration)));
          observer.observe({type:'longtask'});
        },selector);
        const text='aabbcc quick typing '.repeat(10)+'last profile '+rate;
        for(let i=0;i<text.length;i++){
          await phone.keyboard.insertText(text[i]);
          if(i%40===20)await (guideProfile?c.locator('[data-item-id="row-15"] .item-title'):title(c,15)).fill('PEER '+rate+' '+i);
          await sleep(12);
        }
        const local=await input.inputValue();
        const expected=guideProfile?text:text.toUpperCase();
        assert.equal(local,process.env.SSG_MOBILE_BASELINE?expected:text);
        const sent=performance.now();
        await waiting(programText(b),expected);
        const observation=await phone.evaluate(()=>({
          handlers:inputTiming.handlers,render:inputTiming.render,tasks:inputTiming.tasks,
          sameNode:inputTiming.target===document.activeElement
        }));
        const p95=values=>values.sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1];
        if(guideProfile&&!process.env.SSG_MOBILE_BASELINE){
          assert(observation.sameNode,'Guide kept the focused native textarea');
          assert(p95(observation.render)<(rate===1?50:100),'Guide input-to-frame p95 meets the mobile target');
        }
        metrics.mobile.push({rate,inputs:text.length,handlerSamples:observation.handlers.length,
          handlerP95:p95(observation.handlers),frameP95:p95(observation.render),longTasks:observation.tasks.length,
          finalRemoteMs:Math.round(performance.now()-sent),sameNode:observation.sameNode,exact:true});
      }
      if(guideProfile&&!process.env.SSG_MOBILE_BASELINE){
        await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});
        const row='[data-item-id="row-12"]';
        const section='[data-section-id="section-0"]';
        const fields=[
          ['#gTitle','Mixed Case Program'],['#gCall','7:30 AM'],['#gBgm','Mixed BGM'],['#gFile','https://example.invalid/General'],
          [section+' .sec-title','Mixed Section'],[section+' .sec-number','II-aa'],[section+' .sec-notes','Section remarks aa'],
          [row+' .item-title','Mixed Cue aa'],[row+' .item-number','16-aa'],[row+' .item-participants','Participants aa'],
          [row+' .item-link',base+'video-backgrounds/Sky.mp4?CaseSensitive'],[row+' .item-color','#1a2b3c'],
          [section+' .sec-hex','#274369']
        ];
        for(const [path,value] of fields){
          const field=phone.locator(path);
          await field.fill('');
          await phone.keyboard.insertText(value.slice(0,-2));
          await phone.keyboard.insertText(value.slice(-2));
          assert.equal(await field.inputValue(),value,path);
          await field.press('Tab');
        }
        await phone.locator('#gDate').fill('2026-12-06');
        await phone.locator(row+' .item-song-search').fill('temporary search text');
        await phone.locator('#gTitle').focus();
        await waiting(editorStatus(phone),'Live');
        assert.equal(await phone.evaluate(()=>state.guide.sections[0].items[0].media||''),'');
        await phone.locator(section+' .sec-start').fill('10:00 AM');
        await phone.locator(section+' .sec-start').press('Tab');
        await phone.locator(section+' .sec-end').fill('10:30 AM');
        await phone.locator(section+' .sec-end').press('Tab');
        await phone.locator(row+' .item-start').fill('10:02 AM');
        await phone.locator(row+' .item-start').press('Tab');
        await phone.locator(row+' .item-end').fill('10:04 AM');
        await phone.locator(row+' .item-end').press('Tab');
        await phone.locator(row+' .item-trt-input').fill('2:00');
        await phone.locator(row+' .item-trt-input').press('Tab');
        await phone.locator('#gStart').fill('9:00 AM');
        await phone.locator('#gStart').press('Tab');
        assert.equal(await phone.locator('[data-item-id="row-1"] .item-start').inputValue(),'9:01 AM');
        assert.equal(await phone.locator('[data-item-id="row-13"] .item-start').inputValue(),'10:04 AM');
        await input.fill('Aaa');
        await phone.keyboard.press('End');
        await phone.keyboard.press('Enter');
        await phone.keyboard.insertText('bb');
        await phone.keyboard.press('Backspace');
        await phone.keyboard.press('Control+z');
        assert((await input.inputValue()).endsWith('bb'));
        await phone.keyboard.press('ArrowLeft');
        await phone.keyboard.insertText('c');
        await input.evaluate(node=>{
          node.setSelectionRange(node.value.length,node.value.length);
          node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
          node.setRangeText(' Ñ',node.value.length,node.value.length,'end');
          node.dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:'Ñ'}));
          node.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'Ñ'}));
          node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'Ñ'}));
        });
        await phone.context().grantPermissions(['clipboard-read','clipboard-write']);
        await phone.evaluate(()=>navigator.clipboard.writeText(' paste Aa https://example.invalid/Case'));
        await phone.keyboard.press('Control+v');
        const expected=await input.inputValue();
        assert.equal(expected,'Aaa\nbcb Ñ paste Aa https://example.invalid/Case');
        await c.waitForFunction(({row,expected})=>document.querySelector(row+' .item-notes').value===expected,{row,expected});
        await waiting(programText(b),'bcb Ñ paste Aa https://example.invalid/Case');
        await input.evaluate(node=>{
          node.setSelectionRange(2,5,'backward');
          window.selectedGuideInput=node;
        });
        await c.locator('[data-item-id="row-14"] .item-title').fill('Independent peer Cue');
        await phone.waitForFunction(()=>document.querySelector('[data-item-id="row-14"] .item-title').value==='Independent peer Cue');
        assert.deepEqual(await input.evaluate(node=>[
          node===document.activeElement,node===window.selectedGuideInput,node.selectionStart,node.selectionEnd,node.selectionDirection,node.value
        ]),[true,true,2,5,'backward',expected]);
        const remoteTimes=[];
        for(let index=0;index<12;index++){
          const value='Guide remote sample '+index+' end';
          const started=performance.now();
          await phone.locator('[data-item-id="row-14"] .item-title').fill(value);
          await waiting(programText(b),value);
          remoteTimes.push(performance.now()-started);
        }
        remoteTimes.sort((a,b)=>a-b);
        metrics.guideRemote={samples:remoteTimes.length,p95:remoteTimes[Math.ceil(remoteTimes.length*.95)-1]};
        assert(metrics.guideRemote.p95<1000,'Guide remote p95 meets the one-second target');
        await phone.getByRole('button',{name:'Save Guide',exact:true}).click();
        await waiting(phone.locator('#guideSaveStatus'),'Saved');
        await phone.reload();
        await waiting(editorStatus(phone),'Live');
        assert.equal(await input.inputValue(),expected);
        assert.equal(await phone.locator(row+' .item-link').inputValue(),base+'video-backgrounds/Sky.mp4?CaseSensitive');
        assert.equal(await phone.locator(row+' .item-number').inputValue(),'16-aa');
      }
      if(!process.env.SSG_MOBILE_BASELINE&&!guideProfile){
        const input=notes(phone,12);
        await input.press('End');
        const before=await input.inputValue();
        await phone.keyboard.press('Shift+Enter');
        await phone.keyboard.insertText('aa');
        await phone.keyboard.press('Backspace');
        await phone.keyboard.press('Control+z');
        assert((await input.inputValue()).endsWith('aa'));
        await phone.keyboard.press('ArrowLeft');
        await phone.keyboard.insertText('b');
        assert((await input.inputValue()).startsWith(before));
        await input.evaluate(node=>{
          node.setSelectionRange(node.value.length,node.value.length);
          node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
          node.value+=' ñ';
          node.dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:'ñ'}));
          node.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'ñ'}));
          if(!node.value.endsWith('ñ'))throw Error('IME text was rewritten');
          node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'ñ'}));
        });
        assert((await input.inputValue()).endsWith('ñ'));
        await phone.context().grantPermissions(['clipboard-read','clipboard-write']);
        await phone.evaluate(()=>navigator.clipboard.writeText(' paste https://example.invalid/KeepCase Name@Example.org'));
        await phone.keyboard.press('Control+v');
        const native=await input.inputValue();
        assert(native.endsWith(' paste https://example.invalid/KeepCase Name@Example.org'));
        assert.equal(await input.evaluate(node=>getComputedStyle(node).textTransform),'none');
        const expected=await phone.evaluate(text=>SSGSequenceWord.caps(text),native);
        assert(expected.endsWith(' PASTE https://example.invalid/KeepCase Name@Example.org'));
        await c.waitForFunction(value=>document.querySelector('[data-item-id="take-12"] .seq-unified-input')?.value===value,expected);
      }
      await phone.close();
      return;
    }
    if(!process.env.SSG_STEP4_LIBRARY_ONLY){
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
      await waiting(a.locator('#sequencePreviewBody'),'REVISED LINE');
      await waiting(programText(b),'REVISED LINE');
      await notes(a).fill('');
      await b.waitForFunction(()=>!document.querySelector('#displayZoomContent').textContent.includes('REVISED LINE'));
    });
    await caseRun('Same-account separate sessions preserve focused native text during sync',async()=>{
      const other=await open(alice,editorUrl(program));
      try{
        await waiting(editorStatus(other),'Live');
        await notes(a,14).fill('aa native https://example.invalid/Keep');
        await other.waitForFunction(()=>document.querySelectorAll('.seq-unified-input')[14].value==='AA NATIVE https://example.invalid/Keep');
        await notes(a,14).evaluate(node=>{
          window.focusedTake=node;
          node.setSelectionRange(3,9,'backward');
        });
        await title(other,15).fill('same account peer');
        await waiting(programText(b),'SAME ACCOUNT PEER');
        await a.waitForFunction(()=>document.querySelectorAll('.seq-title')[15].value==='SAME ACCOUNT PEER');
        assert.deepEqual(await notes(a,14).evaluate(node=>[node===window.focusedTake,document.activeElement===node,node.value,node.selectionStart,node.selectionEnd]),[
          true,true,'aa native https://example.invalid/Keep',3,9
        ]);
        await notes(other,14).fill('peer changed the focused field');
        await waiting(programText(b),'PEER CHANGED THE FOCUSED FIELD');
        await a.waitForFunction(()=>state.guide.sections[0].items[14].notes==='PEER CHANGED THE FOCUSED FIELD');
        assert.equal(await notes(a,14).inputValue(),'aa native https://example.invalid/Keep');
        await a.evaluate(()=>saveGuideClient());
        await waiting(a.locator('#guideSaveStatus'),'Saved');
        await notes(a,14).blur();
        await a.waitForFunction(()=>document.querySelectorAll('.seq-unified-input')[14].value==='PEER CHANGED THE FOCUSED FIELD');
      }finally{await other.close();}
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
    await populatedGuideRegression();
    if(process.env.SSG_STEP4_LIBRARY)await caseRun('Incoming edits preserve active IME composition',async()=>{
      await notes(a,10).evaluate(node=>{
        window.composingTake=node;
        node.focus();
        node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
        node.value='composed input';
        node.setSelectionRange(4,4);
        node.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
      });
      await title(c,11).fill('REMOTE DURING IME');
      await waiting(programText(b),'REMOTE DURING IME');
      assert.equal(await notes(a,10).evaluate(node=>node===window.composingTake&&node.selectionStart===4),true);
      await notes(a,10).evaluate(node=>node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
      await waiting(programText(b),'COMPOSED INPUT');
      assert.equal(await notes(a,10).inputValue(),'composed input');
      await a.waitForFunction(()=>document.querySelectorAll('.seq-title')[11].value==='REMOTE DURING IME');
    });
    await caseRun('Checkpoint response race and program switching with pending edits',async()=>{
      const readPermanent=async()=>{
        let record;
        await env.withSecurityRulesDisabled(async context=>{
          record=(await getDoc(doc(context.firestore(),'guides',program))).data();
        });
        return record;
      };
      await a.evaluate(()=>{
        const checkpoint=SSGFirebase.live.checkpoint;
        window.checkpointResponses=[];
        SSGFirebase.live.checkpoint=async(...args)=>{
          const saved=await checkpoint(...args);
          if(window.checkpointResponses.length<2)
            await new Promise(resolve=>window.checkpointResponses.push({revision:saved._liveCheckpoint.revision,resolve}));
          return saved;
        };
      });
      const save=a.getByRole('button',{name:'Save Sequence',exact:true});
      await save.click();
      await a.waitForFunction(()=>window.checkpointResponses.length===1);
      const old=await readPermanent();
      await notes(a,7).fill('TYPED AFTER CHECKPOINT');
      await title(c,9).fill('OFFICER CONCURRENT TITLE');
      await waiting(programText(b),'TYPED AFTER CHECKPOINT');
      await waiting(programText(b),'OFFICER CONCURRENT TITLE');
      await Promise.all([save.click(),c.getByRole('button',{name:'Save Sequence',exact:true}).click()]);
      await a.waitForFunction(()=>window.checkpointResponses.length===2);
      const newer=await readPermanent();
      assert.equal(old._liveCheckpoint.generation,newer._liveCheckpoint.generation);
      assert(newer._liveCheckpoint.revision>old._liveCheckpoint.revision);
      assert.equal(newer.sections[0].items[7].notes,'TYPED AFTER CHECKPOINT');
      assert.equal(newer.sections[0].items[9].title,'OFFICER CONCURRENT TITLE');
      await a.evaluate(()=>window.checkpointResponses[1].resolve());
      await waiting(a.locator('#guideSaveStatus'),'Saved');
      await offline(a);
      await online(a);
      await waiting(editorStatus(a),'Live');
      await a.evaluate(()=>window.checkpointResponses[0].resolve());
      assert.equal((await notes(a,7).inputValue()).toUpperCase(),'TYPED AFTER CHECKPOINT');
      assert.equal(await a.evaluate(id=>state.guides.find(g=>g.id===id)._liveCheckpoint.revision,program),newer._liveCheckpoint.revision);
      assert.equal((await readPermanent())._liveCheckpoint.revision,newer._liveCheckpoint.revision);
      await a.evaluate(()=>{
        const checkpoint=SSGFirebase.live.checkpoint;
        SSGFirebase.live.checkpoint=async(...args)=>{
          SSGFirebase.live.checkpoint=checkpoint;
          throw Error('Synthetic interrupted checkpoint');
        };
      });
      await save.click();
      await waiting(a.locator('#guideSaveStatus'),'Save failed');
      await save.click();
      await waiting(a.locator('#guideSaveStatus'),'Saved');
      await notes(a,8).fill('SEQUENCE BEFORE SWITCH');
      await a.evaluate(id=>editGuide(id),flow);
      await a.locator('#gTitle').waitFor();
      await waiting(programText(b),'SEQUENCE BEFORE SWITCH');
      assert.equal(await a.locator('#gTitle').inputValue(),'Guide Engine Test');
      await a.evaluate(id=>editGuide(id),program);
      await waiting(editorStatus(a),'Live');
      assert.equal(await notes(a,8).inputValue(),'SEQUENCE BEFORE SWITCH');
    });
    }
    if(process.env.SSG_STEP4_LIBRARY){
      await caseRun('Real Firestore library search and authenticated Guide and Sequence TRT',async()=>{
        const library=await open(alice,base);
        await library.locator('#savedGuideList').waitFor();
        await library.evaluate(()=>showPage('libraries'));
        const form=library.locator('.library-search');
        for(const [method,query,expected] of [
          ['searchMcgiMedia','café video','Synthetic Café Video'],
          ['searchMcgiMedia','legacy film','Synthetic Legacy Film'],
          ['searchMcgiSongs','harmony song','Synthetic Harmony Song'],
          ['searchMcgiSongs','café legacy','Café Legacy Song'],
          ['searchMcgiLyrics','piñata legacy','Piñata Legacy Lyrics'],
          ['searchMcgiLyrics','harmony lyrics','Synthetic Harmony Lyrics']
        ]){
          await form.locator('select').selectOption(method);
          await form.locator('input').fill(query);
          await form.getByRole('button',{name:'Search',exact:true}).click();
          await waiting(form.locator('.library-results'),expected);
          if(query==='legacy film')assert.match(await form.locator('.library-results a').getAttribute('href'),/Sky\.mp4$/);
        }
        await library.evaluate(id=>editGuide(id),libraryFlow);
        await waiting(editorStatus(library),'Live');
        const guideCard=library.locator('.item-card').first();
        await guideCard.locator('.item-song-search').fill('harmony song');
        await guideCard.getByText('Synthetic Harmony Song',{exact:true}).click();
        await library.waitForFunction(()=>document.querySelector('.item-trt-input').value==='0:45'||document.querySelector('.item-trt-input').value==='00:45');
        assert.match(await guideCard.locator('.item-link').inputValue(),/Sky\.mp4$/);
        assert.match(await library.locator('.item-card').nth(1).locator('.item-start').inputValue(),/9:00:45/);
        await guideCard.locator('.item-song-search').fill('trusted clock '+fixtureId);
        await guideCard.getByText('Synthetic Trusted Clock '+fixtureId,{exact:true}).click();
        assert.match(await guideCard.locator('.item-trt-input').inputValue(),/^0?1:35$/);
        assert.match(await library.locator('.item-card').nth(1).locator('.item-start').inputValue(),/9:01:35/);

        await library.evaluate(id=>editGuide(id),librarySequence);
        await waiting(editorStatus(library),'Live');
        const first=library.locator('.sequence-item').first();
        await library.locator('#sStart').fill('9:00 AM');
        await first.locator('summary').click();
        await first.locator('.seq-media').fill('café video');
        await first.getByText('Synthetic Café Video',{exact:true}).click();
        assert.match(await first.locator('.item-trt-input').inputValue(),/^0?1:02$/);
        assert.match(await library.locator('.sequence-item').nth(1).locator('.seq-time').inputValue(),/9:01:02/);
        await first.locator('.seq-media').fill('trusted clock '+fixtureId);
        await first.getByText('Synthetic Trusted Clock '+fixtureId,{exact:true}).click();
        assert.match(await first.locator('.item-trt-input').inputValue(),/^0?1:35$/);
        assert.match(await library.locator('.sequence-item').nth(1).locator('.seq-time').inputValue(),/9:01:35/);
        await library.getByRole('button',{name:'Save Sequence',exact:true}).click();
        await waiting(library.locator('#guideSaveStatus'),'Saved');
        await library.goto(editorUrl(librarySequence));
        await waiting(editorStatus(library),'Live');
        assert.match(await first.locator('.item-trt-input').inputValue(),/^0?1:35$/);
        await first.locator('summary').click();
        await first.locator('.seq-media').fill('historical restricted '+fixtureId);
        await first.getByText('Synthetic Historical Restricted '+fixtureId,{exact:true}).click();
        try{await waiting(first.locator('.media-duration-status'),'Enter TRT manually');}
        catch(error){
          console.error('Synthetic TRT fixture after selection',await first.evaluate(card=>({
            open:card.querySelector('details').open,status:card.querySelector('.media-duration-status').textContent,
            trt:card.querySelector('.item-trt-input').value,manual:card.dataset.manualTrt,
            selected:card.dataset.mediaUrl.includes('synthetic-no-duration'),sync:document.querySelector('#guideLiveStatus').textContent
          })));
          throw error;
        }
        assert.equal(await first.locator('.item-trt-input').inputValue(),'');
        await first.locator('.item-trt-input').fill('2:00');
        await first.locator('.seq-media').fill('harmony song');
        await first.getByText('Synthetic Harmony Song',{exact:true}).click();
        assert.equal(await first.locator('.item-trt-input').inputValue(),'2:00');
        await first.locator('.item-trt-input').fill('');
        await first.locator('.seq-media').fill('legacy film');
        await first.getByText('Synthetic Legacy Film',{exact:true}).click();
        await library.waitForFunction(()=>/\d+:\d{2}/.test(document.querySelector('.sequence-item .item-trt-input').value));
        await first.locator('.item-trt-input').fill('');
        await first.locator('.seq-link').fill(base+'video-backgrounds/Sky.mp4?manual-sequence');
        await first.locator('.seq-link').press('Tab');
        await library.waitForFunction(()=>/\d+:\d{2}/.test(document.querySelector('.sequence-item .item-trt-input').value));
        await first.locator('.item-trt-input').fill('3:00');
        await first.locator('.seq-link').fill(base+'video-backgrounds/Sky.mp4?manual-override');
        await first.locator('.seq-link').press('Tab');
        assert.equal(await first.locator('.item-trt-input').inputValue(),'3:00');
        await library.evaluate(id=>editGuide(id),libraryFlow);
        await waiting(editorStatus(library),'Live');
        const manual=library.locator('.item-card').first();
        await manual.locator('summary').click();
        await manual.locator('.item-trt-input').fill('');
        await manual.locator('.item-link').fill(base+'video-backgrounds/Sky.mp4?manual-flow');
        await manual.locator('.item-link').press('Tab');
        await library.waitForFunction(()=>/\d+:\d{2}/.test(document.querySelector('.item-card .item-trt-input').value));
        await library.close();
      });
      await caseRun('Real Firestore lyrics retrieval, lineup reload, text and video previews',async()=>{
        const lyrics=await open(alice,base);
        const scriptErrors=[];
        lyrics.on('pageerror',error=>scriptErrors.push(error.message));
        await lyrics.locator('#savedGuideList').waitFor();
        await lyrics.evaluate(()=>{showPage('lyrics');openLyricSearch(0);});
        await lyrics.locator('#lyricSearchInput').fill('harmony lyrics');
        await lyrics.locator('#lyricSearchInput').press('Enter');
        await lyrics.locator('#lyricResults').getByText('Synthetic Harmony Lyrics',{exact:true}).click();
        await waiting(lyrics.locator('#lyricPreviewScreen'),'FOLLOW THE NEXT LINE');
        assert.match(await lyrics.locator('#lyricPreviewScreen').innerText(),/REHEARSAL VERSE 37/);
        lyrics.once('dialog',dialog=>dialog.accept('Correction '+fixtureId));
        await lyrics.evaluate(()=>saveCurrentLyricLineup());
        await waiting(lyrics.locator('#toast'),'Lineup saved');
        await lyrics.locator('.lyric-block-editor').first().fill('LOCAL EDIT AFTER SAVING');
        lyrics.once('dialog',dialog=>dialog.accept(String(dialog.message().split('\n').filter(line=>/^\d+\. Correction /.test(line)).find(line=>line.endsWith(fixtureId)).split('.')[0])));
        await lyrics.evaluate(()=>loadSavedLyricLineup());
        await waiting(lyrics.locator('#lyricPreviewScreen'),'FOLLOW THE NEXT LINE');
        const textPopup=lyrics.waitForEvent('popup');
        await lyrics.getByRole('button',{name:'Send to Prompter',exact:true}).click();
        const text=await textPopup;
        await waiting(text.locator('body'),'A NEW DAY BEGINS');
        await text.close();
        await lyrics.setViewportSize({width:390,height:844});
        await lyrics.evaluate(()=>{setLyricMode('video');openVideoLyricsSearch();});
        await lyrics.locator('#videoLyricSearchInput').fill('harmony lyrics');
        await lyrics.locator('#videoLyricSearchInput').press('Enter');
        await lyrics.locator('#videoLyricResults').getByText('Synthetic Harmony Lyrics',{exact:true}).click();
        await lyrics.waitForFunction(()=>videoLyrics.cues.length>30);
        await lyrics.evaluate(()=>chooseVideoLyricTemplate(5));
        await lyrics.waitForFunction(()=>document.querySelector('#videoLyricsPreviewVideo').readyState>=1);
        await waiting(lyrics.locator('#videoLyricsTemplateStatus'),'Sky');
        const videoPopup=lyrics.waitForEvent('popup');
        await lyrics.getByRole('button',{name:'Open Video Lyrics Prompter'}).click();
        const video=await videoPopup;
        await video.locator('#videoLyricDisplayText').waitFor();
        await video.waitForFunction(()=>[...document.querySelectorAll('video')].some(el=>el.readyState>=1));
        await video.close();
        assert.deepEqual(scriptErrors,[]);
        await lyrics.close();
      });
    }
    if(process.env.SSG_STEP4_LIBRARY_ONLY)return;
    const eventSeconds=Number(process.env.SSG_STEP4_EVENT_SECONDS||0);
    const sustained=process.env.SSG_STEP4_CONTINUOUS==='1';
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
      const observers=process.env.SSG_STEP4_QUICK?0:17;
      for(let index=0;index<observers;index++){
        const reading={deliveries:0,revision:0,callbacks:0,initialDocs:0,bytes:0};
        let ready,reject;
        listenersReady.push(new Promise((resolve,fail)=>{ready=resolve;reject=fail;}));
        let ws, stopped=false, renewal;
        const connect=()=>{
          if(stopped)return;
          const socket=ws=new WebSocket('ws://127.0.0.1:8787/programs/'+program+'/socket',['ssg-live-v1',bob.token]);
          socket.addEventListener('error',()=>reject(Error('Observer socket rejected')));
          socket.addEventListener('message',event=>{
            if(ws!==socket)return;
            const message=JSON.parse(event.data);
            reading.callbacks++;
            reading.bytes+=Buffer.byteLength(event.data);
            if(message.type==='snapshot'){
              assert(message.state.revision>=reading.revision);
              reading.revision=message.state.revision;
              clearTimeout(renewal);
              renewal=setTimeout(()=>{
                connect();
                socket.close();
              },Math.max(1000,(message.leaseRemaining||290000)-15000));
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
          socket.addEventListener('close',()=>{if(ws!==socket)return;clearTimeout(renewal);if(!stopped)connect();});
        };
        reading.close=()=>{stopped=true;clearTimeout(renewal);ws?.close();};
        stopObservers.push(reading.close);
        connect();
        listeners.push(reading);
      }
      await Promise.race([Promise.all(listenersReady),sleep(12000).then(()=>assert(listeners.every(entry=>entry.revision>0),'Simulated readers did not connect'))]);
      const beforeStats=await stats();
      const initial=performance.now(), sample=[];
      const retryBaseline=await a.evaluate(()=>liveEditors.get(state.guide.id).connection.retries());
      const sampledEvery=eventSeconds?80:process.env.SSG_STEP4_QUICK?6:15;
      let totalInputs=0;
      const finalValue='STRESS '+(repetitions-1);
      for(let i=0;i<repetitions;i++){
        if(eventSeconds&&!sustained&&i%40>=10&&i!==repetitions-1){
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
      await b.waitForFunction(final=>[...document.querySelectorAll('[data-item-id="take-6"] .sequence-display-detail')].some(el=>el.textContent===final),finalValue);
      await waiting(editorStatus(a),'Live');
      await c.waitForFunction(final=>document.querySelectorAll('.seq-unified-input')[6]?.value===final,finalValue);
      assert(metrics.latencyMs.length>=sample.length*.90);
      let state=await stats();
      const until=performance.now()+12000;
      while(listeners.some(entry=>entry.revision!==state.revision||entry.notes!==finalValue)&&performance.now()<until){
        await sleep(250);
        state=await stats();
      }
      const outOfSync=listeners.filter(entry=>entry.revision!==state.revision||entry.notes!==finalValue);
      assert.equal(outOfSync.length,0,'Observer revisions '+outOfSync.map(entry=>entry.revision).join(',')+' versus canonical '+state.revision);
      metrics.runtime=Object.fromEntries(['sqliteReads','sqliteWrites','accepted','received','sent','deltaBytes','checkpoints','sockets'].map(key=>[key,state[key]-beforeStats[key]]));
      metrics.snapshotBytes=state.snapshotBytes;
      metrics.retries=await a.evaluate(()=>liveEditors.get(state.guide.id).connection.retries())-retryBaseline;
      metrics.revision=state.revision;
      metrics.stressRevisions=state.revision-beforeStats.revision;
      metrics.editorInputs=totalInputs;
      metrics.inputDutyCycle=totalInputs/repetitions;
      metrics.intendedInputIntervalMs=Math.round(duration/repetitions);
      metrics.durationMs=Math.round(performance.now()-initial);
      metrics.concurrentClients=3+listeners.length;
      metrics.observerDeltaMessages=listeners.reduce((sum,entry)=>sum+entry.deliveries,0);
      metrics.observerCallbacks=listeners.reduce((sum,entry)=>sum+entry.callbacks,0);
      metrics.observerInitialSnapshots=listeners.reduce((sum,entry)=>sum+entry.initialDocs,0);
      metrics.observerJsonBytes=listeners.reduce((sum,entry)=>sum+entry.bytes,0);
      for(const entry of listeners)entry.close();
    });
  }finally{
    for(const stop of stopObservers)stop();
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
