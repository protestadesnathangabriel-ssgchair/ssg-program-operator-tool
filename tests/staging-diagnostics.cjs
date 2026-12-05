const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const {runInNewContext}=require('node:vm');

const source=readFileSync(require.resolve('../staging-diagnostics.js'),'utf8');

function setup(hostname='ssg-operate-v2-staging.web.app'){
  let now=0, timer, blob;
  const button=()=>({listeners:{},append(){},setAttribute(){},addEventListener(event,callback){this.listeners[event]=callback;},
    click(){this.listeners.click?.();}});
  const context={location:{protocol:'https:',hostname},window:{},AbortController,
    performance:{now:()=>now},document:{createElement:button,addEventListener(){}},
    setTimeout(callback,ms){timer={callback,ms};},clearTimeout(){},cancelAnimationFrame(){},
    Blob,URL:{createObjectURL(value){blob=value;return 'blob:trace';},revokeObjectURL(){}}};
  runInNewContext(source,context);
  const trace=context.window.SSGStagingTrace, nodes=[];
  if(trace){
    context.document.createElement=()=>{const node=button();nodes.push(node);return node;};
    trace.mount({append(){}});
  }
  return {trace,start:nodes[1],download:nodes[2],advance:ms=>{now+=ms;},get timer(){return timer;},
    async events(){return JSON.parse(await blob.text()).events;}};
}

test('diagnostics are limited to approved staging hosts',()=>{
  assert.equal(setup('ssg-program-operator-tool.firebaseapp.com').trace,undefined);
  assert.equal(setup('ssg-operate-v2-staging.example.com').trace,undefined);
  assert(setup('ssg-operate-v2-staging.firebaseapp.com').trace);
});

test('operator starts the 90-second clock and expiration leaves a downloadable trace',async()=>{
  const app=setup();
  app.advance(120000);
  app.trace.record('beforeStart');
  assert.equal(app.timer,undefined);
  app.start.click();
  assert(app.trace.active);
  assert.equal(app.timer.ms,90000);
  assert.equal(app.download.textContent,'Stop and Download');
  app.advance(90000);
  app.timer.callback();
  assert.equal(app.trace.active,false);
  assert.equal(app.download.textContent,'Download Diagnostic Recording');
  app.download.click();
  assert.deepEqual(await app.events(),[{at:0,type:'recordingStarted'}]);
});

test('the event cap stops recording and reset discards the trace',async()=>{
  const app=setup();
  app.start.click();
  for(let i=0;i<800;i++)app.trace.record('synthetic');
  assert.equal(app.trace.active,false);
  app.download.click();
  assert.equal((await app.events()).length,600);
  app.trace.reset();
  assert.equal(app.download.hidden,true);
  app.start.click();
  app.advance(90001);
  app.trace.record('lateTimer');
  assert.equal(app.trace.active,false);
  app.download.click();
  assert.equal((await app.events()).length,1);
});
