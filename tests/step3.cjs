const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdirSync} = require('node:fs');
const {resolve, join} = require('node:path');
const {chromium} = require('playwright');

const base = process.env.SSG_TEST_URL || 'http://127.0.0.1:8083/';
assert(new URL(base).hostname === '127.0.0.1', 'Tests require a local server');
const artifacts = resolve(process.env.SSG_TEST_OUTPUT || '/tmp/ssg-step3-artifacts');
mkdirSync(artifacts, {recursive:true});
const item = (id, title, more = {}) => ({id, title, trt:'00:01:00', ...more});
const viewports = [[320,568],[360,800],[390,844],[768,1024],[1024,768],[1366,768],[1920,1080],[2560,1440]];
const sample = Buffer.alloc(44 + 8000);
sample.write('RIFF');
sample.writeUInt32LE(sample.length-8,4);
sample.write('WAVEfmt ',8);
sample.writeUInt32LE(16,16);
sample.writeUInt16LE(1,20);
sample.writeUInt16LE(1,22);
sample.writeUInt32LE(8000,24);
sample.writeUInt32LE(8000,28);
sample.writeUInt16LE(1,32);
sample.writeUInt16LE(8,34);
sample.write('data',36);
sample.writeUInt32LE(8000,40);
sample.fill(128,44);
const fixtures = {
  legacy: {id:'legacy', type:'PROGRAM_FLOW', title:'Legacy Program', formalStart:'8:00 AM',
    sections:[{id:'old-section', title:'I. Legacy Section', color:'#23557a', items:[item('old-item','Legacy Opening',{number:'A'})]}],
    standaloneItems:[item('old-extra','Legacy Closing',{number:'',link:'https://example.invalid/Closing'})]},
  mixed: {id:'mixed', type:'PROGRAM_FLOW', title:'Broadcast Run of Show', programStartedAt:Date.now()-120000, formalStart:'8:00 AM',
    entryOrder:['item:opening','section:block','item:closing'],
    sections:[{id:'block', title:'Main program', number:'I', color:'#19245e', items:[item('talk','Main presentation',{number:'2'})]}],
    standaloneItems:[item('opening','Opening cue',{number:'1'}),item('closing','Closing cue',{number:'3'})]},
  sequence: {id:'sequence', type:'PROGRAM_SEQUENCE', title:'Broadcast script', hosts:[{name:'Host One',color:'#39FF14'}],
    sections:[{id:'sequence-takes', items:[item('take0','Introduction',{number:'0', notes:'ONCAM: Host One\nVisit https://example.invalid/CaseSensitive'}),
      item('take1','Next segment',{number:'1',notes:''})]}]}
};

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
  let failures = 0;
  async function check(name, run, role='officer', sdk=false) {
    const context = await browser.newContext({viewport:{width:1366,height:768}, permissions:['clipboard-read','clipboard-write']});
    const external = new Set();
    const reported = [];
    await context.addInitScript(({role,fixtures,origin})=>{
      if(window.top!==window||location.origin!==origin)return;
      localStorage.setItem('ssg-test-role',role);
      if(role)localStorage.setItem('SSG_PF_AUTH_V1',JSON.stringify({token:'synthetic-'+role,role}));
      window.__fixtures=fixtures;
    },{role,fixtures,origin:new URL(base).origin});
    await context.route('**/*', async route=>{
      const url = new URL(route.request().url());
      if(url.origin === new URL(base).origin) {
        if(url.pathname==='/synthetic-test.wav')return route.fulfill({contentType:'audio/wav',body:sample});
        if(!sdk && url.pathname.endsWith('/firebase-adapter.js')) return route.fulfill({path:join(__dirname,'mock-adapter.js'),contentType:'application/javascript'});
        return route.continue();
      }
      if(url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/11.10.0/')) {
        const body = sdk ? execFileSync('curl',['-fsS','--max-time','15',url.href]) : '';
        if(sdk) external.add(url.pathname);
        return route.fulfill({contentType:'application/javascript',body});
      }
      return route.fulfill({status:200,body:''});
    });
    context.on('response',response=>{
      const url=new URL(response.url());
      if(url.origin===new URL(base).origin&&response.status()>=400)reported.push('Local HTTP '+response.status()+' '+url.pathname);
    });
    context.on('page',page=>{
      page.on('pageerror',err=>reported.push(err.message));
      page.on('console',msg=>{if(msg.type()==='error')reported.push(msg.text());});
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const screenshot = name=>page.screenshot({path:join(artifacts,name+'.png'),animations:'disabled'});
    try {
      await page.goto(base);
      await run(page,screenshot,external);
      assert.deepEqual(reported,[]);
      console.log('PASS',name);
    } catch(err) {
      failures++;
      console.error('FAIL',name,err.message,reported);
      await screenshot('failure-'+name.replace(/\W+/g,'-')).catch(()=>{});
    } finally {
      await context.unrouteAll({behavior:'ignoreErrors'});
      await context.close();
    }
  }
  const dashboard = page=>page.locator('#savedGuideList').waitFor();
  const open = (page, title)=>page.locator('#savedGuideList .guide-row').filter({hasText:title}).getByRole('button',{name:'Open',exact:true}).click();
  const layout = page=>page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth}));
  const checkLayout = async page=>{const box=await layout(page);assert(box.scroll<=box.viewport, JSON.stringify(box));};
  const button = (page,name)=>page.getByRole('button',{name,exact:true});
  const text = locator=>locator.innerText();
  const waitText = (locator, value)=>locator.filter({hasText:value}).waitFor();
  const ordered = (value, tokens)=>{
    let cursor=-1;
    for(const token of tokens){const position=value.indexOf(token,cursor+1);assert(position>cursor,token+' missing or out of order');cursor=position;}
  };

  await check('Real Firebase SDK startup and existing sign-in screen',async(page,_screen,external)=>{
    await button(page,'Continue with Google').waitFor();
    assert.equal(external.size,3);
    assert(await page.evaluate(()=>!!window.firebase?.apps.length&&!!window.SSGFirebase));
    assert(!/continue as guest|guest mode/i.test(await text(page.locator('body'))));
  },'',true);

  await check('Officer dashboard and eight responsive viewports',async(page,screen)=>{
    await dashboard(page);
    await screen('dashboard-desktop');
    for(const [width,height] of viewports){
      await page.setViewportSize({width,height});
      await checkLayout(page);
    }
    await page.setViewportSize({width:390,height:844});
    await screen('dashboard-mobile');
    await button(page,'Open navigation').click();
    await button(page,'Program Guide').waitFor();
    await screen('drawer-mobile');
  });

  await check('Viewer navigation, editor guards and read-only Tech View',async(page,screen)=>{
    await dashboard(page);
    assert.deepEqual(await page.locator('.nav button').allTextContents(),['Dashboard','Onsite Tech View']);
    await page.evaluate(()=>{showPage('editor');createGuide();createSequenceGuide();editGuide('mixed');});
    assert(await page.locator('#page-home').evaluate(node=>node.classList.contains('active')));
    assert.equal(await button(page,'New program guide').count(),0);
    await page.evaluate(()=>hideToast());
    await screen('viewer');
    await page.locator('.nav').getByRole('button',{name:'Onsite Tech View'}).click();
    await page.getByLabel('Select Program Flow').selectOption('mixed');
    const table=page.locator('#page-tech .tech-table');
    await table.waitFor();
    assert.equal(await table.locator('th').count(),4);
    ordered(await text(table),['Opening cue','Main program','Main presentation','Closing cue']);
    assert.equal(await table.locator('th').first().evaluate(node=>getComputedStyle(node).position),'sticky');
    await button(page,'Zoom in').click();
    await button(page,'125%').waitFor();
    await screen('onsite-tech');
    await button(page,'Full screen').click();
    assert(await page.evaluate(()=>!!document.fullscreenElement||!!document.querySelector('.tech-expanded')));
    await page.evaluate(()=>document.fullscreenElement&&document.exitFullscreen());
    for(const [width,height] of viewports){await page.setViewportSize({width,height});await checkLayout(page);}
    await button(page,'Follow Online Operator').click();
    await waitText(page.locator('#operatorFollowList'), 'No');
  },'viewer');

  await check('Administrator request workspace',async(page)=>{
    await dashboard(page);
    await button(page,'Administration').click();
    await waitText(page.locator('#adminRequestList'),'Synthetic applicant');
    page.once('dialog',dialog=>dialog.accept());
    await button(page,'Approve').click();
  },'admin');

  await check('Guide mixed order, numbering, timing, save, reopen and DOCX',async(page,screen)=>{
    await dashboard(page);
    await button(page,'Program Guide').first().click();
    await page.locator('#gTitle').fill('Local test guide');
    await page.locator('#gStart').fill('8:00 AM');
    await button(page,'Add Item').click();
    await page.locator('.item-title').first().fill('First cue');
    await page.locator('.item-trt-input').first().fill('1:00');
    await button(page,'Add Section').click();
    await page.locator('.sec-title').first().fill('Middle block');
    await button(page,'Add Item to Section').first().click();
    await page.locator('.item-title').nth(1).fill('Second cue');
    await page.locator('.item-trt-input').nth(1).fill('2:00');
    await button(page,'Add Section').click();
    await page.locator('.sec-title').nth(1).fill('Empty block');
    await button(page,'Add Item').click();
    await page.locator('.item-title').last().fill('Third cue');
    await page.locator('.item-trt-input').last().fill('1:00');
    assert.deepEqual(await page.locator('.item-number').evaluateAll(nodes=>nodes.map(n=>n.value)),['1','2','3']);
    assert.equal(await page.locator('.item-start').last().inputValue(),'8:03 AM');
    await page.locator('.item-number').first().fill('');
    await page.locator('.sec-number').first().fill('OPEN');
    await page.locator('.item-card').last().getByLabel('Move item to').selectOption({label:'Middle block'});
    assert.equal(await page.locator('.section-card').first().locator('.item-card').count(),2);
    await page.locator('.section-card').first().locator('.item-card').last().getByLabel('Move item to').selectOption('root');
    await page.getByLabel('Move section up').last().click();
    assert.equal(await page.locator('.item-number').first().inputValue(),'');
    assert.equal(await page.locator('.sec-number').last().inputValue(),'OPEN');
    await page.locator('#guideAutoNumber').uncheck();
    await page.locator('.item-number').last().fill('END');
    await page.getByText('Links, colors and production notes',{exact:true}).first().click();
    await page.locator('.item-color').first().fill('#34256a');
    await page.locator('.item-link').first().fill('https://example.invalid/First');
    await button(page,'Save Guide').first().click();
    await page.waitForFunction(()=>Object.values(JSON.parse(localStorage.getItem('ssg-test-records')||'{}')).some(g=>g.title==='Local test guide'));
    await button(page,'Dashboard').click();
    await open(page,'Local test guide');
    const preview=page.locator('#livePreviewBody');
    await preview.waitFor();
    ordered(await text(preview),['First cue','Empty block','Middle block','Second cue','Third cue']);
    assert.equal(await page.locator('.item-number').first().inputValue(),'');
    assert.equal(await page.locator('.item-number').last().inputValue(),'END');
    assert(!/standalone item/i.test(await text(page.locator('body'))));
    await page.evaluate(()=>hideToast());
    await screen('guide-mixed-desktop');
    await page.evaluate(()=>window.scrollTo(0,0));
    await screen('guide-desktop');
    for(const [width,height] of viewports){
      await page.setViewportSize({width,height});
      await checkLayout(page);
    }
    await page.setViewportSize({width:390,height:844});
    await page.locator('.item-card').first().scrollIntoViewIfNeeded();
    await screen('guide-mobile');
    await button(page,'Show preview').click();
    assert(await preview.isVisible());
    await page.setViewportSize({width:1366,height:768});
    await page.locator('#gTitle').fill('Unsaved DOCX title');
    await button(page,'Export to Word').click();
    assert.deepEqual(await page.locator('#flowWordPaper option').evaluateAll(options=>options.map(option=>option.value)),['a4','letter','folio','legal']);
    await page.locator('#flowWordPaper').selectOption('folio');
    await page.locator('#flowWordOrientation').selectOption('landscape');
    await page.locator('#flowWordName').fill('Guide output');
    const [download]=await Promise.all([page.waitForEvent('download'),button(page,'Export Word Document').click()]);
    assert.equal(download.suggestedFilename(),'Guide output.docx');
    await verifyDocx(download,'guide',['Unsaved DOCX title','First cue','Empty block','Middle block','Second cue','Third cue'],['<w:tbl>','34256a','<w:hyperlink','w:orient="landscape"','w:ascii="Arial"','w:gridSpan w:val="4"']);
    await button(page,'Full Preview').click();
    ordered(await text(page.locator('#previewModal .modal-body')),['First cue','Empty block','Middle block','Second cue','Third cue']);
    await page.locator('#previewModal').getByRole('button',{name:'Close'}).click();
    const populated=page.locator('.section-card').last();
    page.once('dialog',dialog=>dialog.dismiss());
    await populated.getByRole('button',{name:'Remove',exact:true}).first().click();
    assert.equal(await page.locator('.section-card').count(),2);
    page.once('dialog',dialog=>dialog.accept());
    await populated.getByRole('button',{name:'Remove',exact:true}).first().click();
    assert.equal(await page.locator('.section-card').count(),1);
  });

  await check('Legacy guide and template compatibility',async(page)=>{
    await dashboard(page);
    await open(page,'Legacy Program');
    ordered(await text(page.locator('#livePreviewBody')),['I. Legacy Section','Legacy Opening','Legacy Closing']);
    assert.equal(await page.locator('.item-number').last().inputValue(),'');
    await button(page,'Use CP/FC Template').click();
    await waitText(page.locator('#livePreviewBody'),'Legacy Opening');
  });

  await check('Sequence uppercase selection, paste, clipboard, spacing and DOCX',async(page,screen)=>{
    await dashboard(page);
    await open(page,'Broadcast script');
    const script=page.locator('.seq-unified-input').first();
    await script.waitFor();
    const value='ONCAM: host one\nVisit https://example.invalid/CaseSensitive\nmail Test.User@example.invalid';
    await page.evaluate(value=>{
      const el=document.querySelector('.seq-unified-input');
      el.value=value;const cursor=value.indexOf('CaseSensitive')+4;
      el.setSelectionRange(cursor,cursor+4,'backward');
      el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}));
    },value);
    const canonical='ONCAM: HOST ONE\nVISIT https://example.invalid/CaseSensitive\nMAIL Test.User@example.invalid';
    assert.equal(await script.inputValue(),value);
    assert.equal(await script.evaluate(el=>getComputedStyle(el).textTransform),'none');
    assert.equal(await script.evaluate(el=>el.selectionStart),value.indexOf('CaseSensitive')+4);
    await script.focus();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+c');
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),canonical);
    await script.blur();
    await page.waitForFunction(expected=>document.querySelector('.seq-unified-input').value===expected,canonical);
    assert(await page.locator('#sequencePreviewBody .sequence-preview-oncam').count());
    await screen('sequence-desktop');
    for(const [width,height] of viewports){
      await page.setViewportSize({width,height});
      await checkLayout(page);
    }
    await page.setViewportSize({width:390,height:844});
    await script.scrollIntoViewIfNeeded();
    await screen('sequence-mobile');
    await page.setViewportSize({width:1366,height:768});
    await button(page,'Export to Word').click();
    const defaults=await page.locator('#sequenceWordModal select').evaluateAll(inputs=>Object.fromEntries(inputs.map(input=>[input.id,input.value])));
    assert.deepEqual(defaults,{seqWordPaper:'letter',seqWordOrientation:'portrait',seqWordColumns:'2',seqWordBackground:'black',seqWordFont:'Tahoma',seqWordSize:'12'});
    const [download]=await Promise.all([page.waitForEvent('download'),button(page,'Export Word Document').click()]);
    await verifyDocx(download,'sequence',['[TAKE 0]','https://example.invalid/CaseSensitive','[TAKE 1]'],['<w:cols w:num="2"','w:after="','FFC000','DAF2D0','00B050','Tahoma']);
    const native=execFileSync('unzip',['-p',join(artifacts,'sequence.docx'),'word/document.xml'],{encoding:'utf8'});
    const emptyParagraphs=[...native.matchAll(/<w:p>[^]*?<\/w:p>/g)].filter(match=>/<w:t xml:space="preserve"><\/w:t>/.test(match[0]));
    assert(emptyParagraphs.some(match=>match.index>native.indexOf('[TAKE 0]')&&match.index<native.indexOf('[TAKE 1]')));
    assert(emptyParagraphs.some(match=>match.index>native.indexOf('[TAKE 1]')&&match.index<native.indexOf('END OF PROGRAM')));
    await button(page,'Save Sequence').click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('ssg-test-records')||'{}').sequence?.sections[0].items[0].notes.includes('MAIL'));
    await openFromDashboard(page,'BROADCAST SCRIPT');
    assert.equal(await page.locator('.seq-unified-input').first().inputValue(),
      'ONCAM: HOST ONE\nVISIT https://example.invalid/CaseSensitive\nMAIL Test.User@example.invalid');
  });

  await check('Existing libraries and automatic TRT with override',async(page,screen)=>{
    await dashboard(page);
    await button(page,'Libraries').click();
    await page.getByLabel('Search',{exact:true}).fill('synthetic');
    await button(page,'Search').click();
    await waitText(page.locator('.library-results'),'Synthetic media');
    await screen('media-library');
    await page.getByLabel('Library',{exact:true}).selectOption('searchMcgiSongs');
    await button(page,'Search').click();
    await waitText(page.locator('.library-results'),'Synthetic song');
    await page.getByLabel('Library',{exact:true}).selectOption('searchMcgiLyrics');
    await button(page,'Search').click();
    await waitText(page.locator('.library-results'),'Synthetic lyrics');
    await openFromDashboard(page,'Broadcast script');
    const card=page.locator('.sequence-item').last();
    await card.getByText('Media, link and timing',{exact:true}).click();
    const search=card.locator('.seq-media');
    await card.getByLabel('Take TRT').fill('');
    await search.fill('synthetic');
    await card.locator('.media-picker-results').getByText('Synthetic media',{exact:true}).click();
    assert.equal(await card.getByLabel('Take TRT').inputValue(),'01:05');
    await card.getByLabel('Take TRT').fill('2:30');
    await search.fill('unknown');
    await card.locator('.media-picker-results').getByText('Unknown duration',{exact:true}).click();
    assert.equal(await card.getByLabel('Take TRT').inputValue(),'2:30');
    await card.getByLabel('Take TRT').fill('');
    await search.fill('unknown');
    await card.locator('.media-picker-results').getByText('Unknown duration',{exact:true}).click();
    await waitText(card.locator('.media-duration-status'),'Enter TRT manually');
    await search.fill('Browser metadata');
    await card.locator('.media-picker-results').getByText('Browser metadata',{exact:true}).click();
    await waitText(card.locator('.media-duration-status'),'TRT from media');
    assert.equal(await card.getByLabel('Take TRT').inputValue(),'00:01');
    await openFromDashboard(page,'Legacy Program');
    const item=page.locator('.item-card').first();
    await item.locator('.item-trt-input').fill('');
    await item.locator('.item-song-search').fill('Synthetic song');
    await item.locator('.song-picker-results').getByText('Synthetic song',{exact:true}).click();
    assert.equal(await item.locator('.item-trt-input').inputValue(),'01:30');
    assert.equal(await item.locator('.item-end').inputValue(),'8:01:30 AM');
  });

  await check('Drag mixed entries and retain explicit schedule overrides',async(page)=>{
    await dashboard(page);
    await open(page,'Broadcast Run of Show');
    const root=page.locator('#sectionsRoot');
    const opening=root.locator(':scope > .item-card').first();
    await opening.locator('.item-start').fill('9:00 AM');
    await opening.locator('.item-start').press('Tab');
    assert.equal(await opening.locator('.item-end').inputValue(),'9:01 AM');
    const drag=await page.evaluateHandle(()=>new DataTransfer());
    await opening.getByLabel('Drag to reorder program item').dispatchEvent('dragstart',{dataTransfer:drag});
    await root.locator(':scope > .section-card .section-header').dispatchEvent('drop',{dataTransfer:drag,clientY:0});
    assert.equal(await root.locator(':scope > .section-card .item-card').count(),2);
    assert.equal(await root.locator('.item-card').nth(1).locator('.item-start').inputValue(),'9:00 AM');
    await root.locator('.item-card').last().getByLabel('Add program item above').click();
    assert.equal(await root.locator(':scope > .item-card').count(),2);
  });

  await check('Shared guide and lyrics workspaces',async(page)=>{
    await dashboard(page);
    await page.goto(base+'?mode=share&guideId=mixed');
    await page.getByRole('heading',{name:'Broadcast Run of Show'}).waitFor();
    await page.getByRole('button',{name:/Open as Host View/}).waitFor();
    await page.goto(base);
    await button(page,'Lyrics Prompter').click();
    await page.locator('.lyric-block-editor').first().fill('Synthetic lyrics');
    await waitText(page.locator('.lyric-preview-stage'),'Synthetic lyrics');
    await button(page,'Libraries').click();
    await button(page,'Open Video Lyrics').click();
    await button(page,'+ Add Song to Lineup').click();
    await page.locator('#videoLyricSearchInput').fill('Synthetic lyrics');
    await button(page,'Search lyrics').click();
    const result=page.locator('#videoLyricResults').getByText('Synthetic lyrics',{exact:true});
    await result.click();
    await page.locator('#page-lyrics input[value="First test verse"]').waitFor();
    const [display]=await Promise.all([page.waitForEvent('popup'),page.getByRole('button',{name:/Open Video Lyrics Prompter/}).click()]);
    await waitText(display.locator('#videoLyricDisplayText'),'Synthetic lyrics');
    await display.close();
  });

  await check('Live editor payload and same-browser display retain ordering and scroll',async(page)=>{
    await dashboard(page);
    await open(page,'Broadcast Run of Show');
    const display=await page.context().newPage();
    const errors=[];
    display.on('pageerror',error=>errors.push(error.message));
    await display.setViewportSize({width:390,height:300});
    await display.goto(base+'?mode=display&guideId=mixed');
    const displayContent=display.locator('#displayZoomContent');
    await waitText(displayContent,'Opening cue');
    const scrollArea=display.locator('#displayContent');
    const position=await scrollArea.evaluate(node=>{node.scrollTop=60;return node.scrollTop;});
    assert(position>0);
    await page.locator('.item-title').first().fill('Revised opening cue');
    await waitText(displayContent,'Revised opening cue');
    assert.equal(await scrollArea.evaluate(node=>node.scrollTop),position);
    ordered(await text(displayContent),['Revised opening cue','Main program','Main presentation','Closing cue']);
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('ssg-test-draft:mixed')||'null')?.standaloneItems[0].title==='Revised opening cue');
    assert.deepEqual(errors,[]);
    await display.close();
  });

  await check('Fullscreen displays, Manila clock and shared timestamp',async(page,screen)=>{
    for(const [mode,id,expected,name] of [['display','mixed','Opening cue','prompter-guide'],['display','sequence','INTRODUCTION','prompter-sequence'],['host','sequence','INTRODUCTION','host-view']]){
      await page.goto(base+'?mode='+mode+'&guideId='+id);
      await waitText(page.locator('#displayZoomContent'),expected);
      assert.equal(await page.locator('.display-control-pane,.control-shell').count(),0);
      assert.match(await text(page.locator('#productionClock')),/\d{1,2}:\d\d:\d\d [AP]M/);
      const manila=await page.evaluate(()=>new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium'}).format());
      assert.equal(await text(page.locator('#productionDate')),manila);
      assert.match(await text(page.locator('#productionTrt')),id==='mixed'?/^00:0[2-5]:\d\d$/:/^—$/);
      for(const [width,height] of viewports){await page.setViewportSize({width,height});await checkLayout(page);}
      await page.setViewportSize({width:1366,height:768});
      await button(page,'Fullscreen').click();
      assert(await page.evaluate(()=>!!document.fullscreenElement));
      await checkLayout(page);
      await screen(name);
      if(mode==='display') {
        await button(page,'Start cue').click();
        await page.locator('#displayTimer').waitFor();
      }
      await page.evaluate(()=>document.exitFullscreen());
    }
  });

  async function openFromDashboard(page,title){
    await button(page,'Dashboard').click();
    await open(page,title);
  }
  async function verifyDocx(download, name, tokens, required){
    const path=join(artifacts,name+'.docx');
    await download.saveAs(path);
    execFileSync('unzip',['-t',path]);
    const xml=execFileSync('unzip',['-p',path,'word/document.xml'],{encoding:'utf8'});
    for(const token of required)assert(xml.includes(token),token);
    ordered(xml,tokens);
    execFileSync('python3',['-c','import zipfile,sys,xml.etree.ElementTree as E; z=zipfile.ZipFile(sys.argv[1]); [E.fromstring(z.read(n)) for n in z.namelist()]',path]);
  }
  await browser.close();
  process.exitCode=failures?1:0;
})().catch(error=>{console.error(error);process.exitCode=1;});
