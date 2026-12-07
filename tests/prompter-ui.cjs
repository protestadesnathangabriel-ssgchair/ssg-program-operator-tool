const assert=require('node:assert/strict');
const {mkdirSync}=require('node:fs');
const {join}=require('node:path');
const {chromium}=require('playwright');

const origin='http://127.0.0.1:8764';
const output=process.env.SSG_PROMPTER_SCREENSHOTS||'/tmp/ssg-prompter-ui';
mkdirSync(output,{recursive:true});
const fixture={id:'rehearsal',title:'Sunday Program',type:'PROGRAM_FLOW',formalStart:'9:00 AM',
  programStartedAt:Date.now()-133000,
  sections:[{id:'opening',title:'Opening',items:[
    {id:'welcome',title:'Welcome and opening remarks',number:'1',trt:'2:00',
      notes:'Welcome everyone. Please take your seats as we prepare to begin.'},
    {id:'music',title:'Opening musical presentation',number:'2',trt:'4:00',
      notes:'Stand by for the first video playback and bring the stage lights up.'},
    ...Array.from({length:12},(_,index)=>({id:'cue-'+index,title:'Program cue '+(index+3),
      trt:'1:00',notes:'Hold the reading pace. Advance to the next cue when ready.'}))
  ]}]};

async function bounds(page){
  const info=await page.evaluate(()=>{
    const box=id=>document.getElementById(id).getBoundingClientRect();
    const reading=box('displayContent'), text=box('displayZoomContent'), marker=box('readingMarker');
    const footer=document.querySelector('.production-footer').getBoundingClientRect();
    return {height:reading.height,ratio:(marker.top+marker.height/2-reading.top)/reading.height,
      clearance:text.left-marker.right,footerBottom:footer.bottom,viewportHeight:innerHeight,
      horizontalOverflow:document.documentElement.scrollWidth-innerWidth,
      fits:[...document.querySelectorAll('.production-metric strong')].every(node=>node.scrollWidth<=node.clientWidth+1)};
  });
  assert(info.height>70,JSON.stringify(info));
  assert(Math.abs(info.ratio-.25)<.015,JSON.stringify(info));
  assert(info.clearance>=8,JSON.stringify(info));
  assert(info.footerBottom<=info.viewportHeight+1,JSON.stringify(info));
  assert(info.horizontalOverflow<=0&&info.fits,JSON.stringify(info));
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    const context=await browser.newContext();
    await context.addInitScript(guide=>{
      localStorage.setItem('ssg-test-role','officer');
      localStorage.setItem('SSG_PF_AUTH_V1',JSON.stringify({token:'synthetic-officer',role:'officer'}));
      window.__fixtures={[guide.id]:guide};
    },fixture);
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.fulfill({status:200,body:''});
      if(url.pathname.endsWith('/firebase-adapter.js'))return route.fulfill({
        path:join(__dirname,'mock-adapter.js'),contentType:'application/javascript'
      });
      return route.continue();
    });
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    for(const [name,width,height] of [['desktop',1440,900],['tablet',768,1024],['mobile',390,844],['small-mobile',320,568]]){
      await page.setViewportSize({width,height});
      await page.goto(origin+'/?mode=display&guideId=rehearsal');
      await page.locator('#displayZoomContent').getByText('Welcome and opening remarks',{exact:false}).first().waitFor();
      await bounds(page);
      assert.match((await page.locator('#productionClock').textContent()).trim(),/^\d{1,2}:\d{2}:\d{2}\s+[AP]M$/);
      assert.notEqual(await page.locator('#productionDate').textContent(),'—');
      assert.match(await page.locator('#productionTrt').textContent(),/^\d{2}:\d{2}:\d{2}$/);
      assert.equal(await page.locator('#productionTrt').evaluate(node=>getComputedStyle(node).color),'rgb(255, 219, 85)');
      const position=await page.locator('#readingMarker').evaluate(marker=>marker.getBoundingClientRect().top);
      await page.locator('#displayContent').evaluate(node=>{node.scrollTop=130;});
      assert(await page.locator('#displayContent').evaluate(node=>node.scrollTop>0));
      assert.equal(await page.locator('#readingMarker').evaluate(marker=>marker.getBoundingClientRect().top),position);
      const toggle=page.getByRole('button',{name:'Reading marker'});
      const offset=await page.locator('#displayContent').evaluate(node=>node.scrollTop);
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-pressed'),'false');
      assert.equal(await page.locator('#readingMarker').isVisible(),false);
      assert.equal(await page.locator('#displayContent').evaluate(node=>node.scrollTop),offset);
      await toggle.click();
      await page.locator('#displayContent').evaluate(node=>{node.scrollTop=0;});
      await page.getByRole('button',{name:'Fullscreen'}).click();
      await page.waitForFunction(()=>!!document.fullscreenElement);
      await bounds(page);
      await page.getByRole('button',{name:'Fullscreen'}).click();
      await page.waitForFunction(()=>!document.fullscreenElement);
      if(name!=='small-mobile')await page.screenshot({path:join(output,'program-'+name+'.png')});
    }
    for(const [label,status] of [['Start cue','running'],['Pause','paused'],['Done','ended']]){
      const button=page.getByRole('button',{name:label,exact:true});
      assert.equal(await button.locator('svg[aria-hidden="true"]').count(),1);
      await button.click();
      await page.waitForFunction(status=>cueState.timers.welcome.status===status,status);
    }
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press('Space');
    assert(await page.evaluate(()=>displayState.scrolling));
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(()=>displayState.scrolling),false);

    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+'/?mode=host&guideId=rehearsal');
    await page.locator('#displayZoomContent').getByText('Welcome and opening remarks',{exact:false}).first().waitFor();
    await bounds(page);
    await page.getByRole('button',{name:'Zoom in'}).click();
    assert.equal(await page.locator('#hostZoomValue').textContent(),'110%');
    await page.getByRole('button',{name:'Reset'}).click();
    assert.equal(await page.locator('#hostZoomValue').textContent(),'100%');
    await page.screenshot({path:join(output,'host-mobile.png')});
    await page.goto(origin+'/');
    await page.waitForFunction(()=>typeof state!=='undefined'&&!!state.auth?.token);
    await page.evaluate(()=>{
      showPage('lyrics');
      activeLyricBlock().text='Synthetic line for the lyrics preview\n'.repeat(100);
      updateLyricPreview();
    });
    const lyricPlay=page.getByRole('button',{name:'Play',exact:true});
    assert.equal(await lyricPlay.locator('svg[aria-hidden="true"]').count(),1);
    await lyricPlay.click();
    await page.getByRole('button',{name:'Pause',exact:true}).click();
    for(const label of ['Previous block','Next block'])
      assert.equal(await page.getByRole('button',{name:label}).locator('svg[aria-hidden="true"]').count(),1);
    assert.deepEqual(errors,[]);
    console.log('PASS prompter footer, marker, cue actions, shortcuts, host zoom, lyric icons and fullscreen at four widths');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
