const test=require('node:test');
const assert=require('node:assert/strict');
const {targets}=require('../staging/prepare.mjs');
const config={environment:'staging',firebaseProject:'ssg-operate-v2-staging',hostingSite:'ssg-operate-v2-staging',
  workerName:'ssg-operate-v2-staging',cloudflareAccountId:'a'.repeat(32),workersSubdomain:'stage-account',
  firebaseWeb:{apiKey:'AIza'+'a'.repeat(35),appId:'1:1234567:web:abcdef',
    projectId:'ssg-operate-v2-staging',authDomain:'ssg-operate-v2-staging.firebaseapp.com'}};
test('derives only exact staging transports',()=>{
  const result=targets(config);
  assert.equal(result.origin,'https://ssg-operate-v2-staging.web.app');
  assert.equal(result.worker,'https://ssg-operate-v2-staging.stage-account.workers.dev');
});
test('rejects association with production, local, missing and ambiguous targets',()=>{
  for(const change of [
    {firebaseProject:'ssg-program-operator-tool'},{hostingSite:'ssg-program-operator-tool'},
    {workerName:'ssg-operate-live'},{environment:'production'},{environment:'local'},
    {hostingSite:undefined},{cloudflareAccountId:undefined},{workersSubdomain:'x.workers.dev/path'},
    {frontendOrigin:'https://attacker.invalid'},{firebaseWeb:{...config.firebaseWeb,projectId:'other'}},
    {firebaseWeb:{...config.firebaseWeb,authDomain:'ssg-program-operator-tool.firebaseapp.com'}},
    {firebaseWeb:{...config.firebaseWeb,privateKey:'fake'}}
  ])assert.throws(()=>targets({...config,...change}));
});

test('Workerd staging origin, health and isolation guards',async()=>{
  const {buildSync}=require('esbuild');
  const {Miniflare}=require('miniflare');
  const script=buildSync({entryPoints:['worker/index.mjs'],bundle:true,write:false,format:'esm',
    platform:'browser',external:['cloudflare:workers']}).outputFiles[0].text;
  const origin='https://ssg-operate-v2-staging.web.app';
  const bindings={ENVIRONMENT:'staging',FRONTEND_ORIGIN:origin,FIREBASE_PROJECT:config.firebaseProject};
  const runtime=new Miniflare({modules:true,script,compatibilityDate:'2025-09-01',
    bindings,durableObjects:{PROGRAMS:{className:'LiveProgram',useSQLite:true}}});
  try{
    const base='https://staging-runtime.invalid';
    const route=base+'/programs/stage-sequence/socket';
    assert.deepEqual(await (await runtime.dispatchFetch(base+'/health')).json(),{ok:true,environment:'staging'});
    assert.equal((await runtime.dispatchFetch(route,{method:'OPTIONS',headers:{Origin:origin}})).headers.get('access-control-allow-origin'),origin);
    assert.equal((await runtime.dispatchFetch(route,{method:'OPTIONS',headers:{Origin:'https://other.invalid'}})).status,403);
    assert.equal((await runtime.dispatchFetch(route,{method:'OPTIONS'})).status,403);
    assert.equal((await runtime.dispatchFetch(route,{headers:{Origin:origin,Upgrade:'websocket',
      'Sec-WebSocket-Protocol':'ssg-live-v1, invalid.token.sig'}})).status,401);
    await runtime.setOptions({modules:true,script,compatibilityDate:'2025-09-01',
      bindings:{...bindings,FIREBASE_PROJECT:'ssg-program-operator-tool'},
      durableObjects:{PROGRAMS:{className:'LiveProgram',useSQLite:true}}});
    assert.equal((await runtime.dispatchFetch(base+'/health')).status,503);
  }finally{await runtime.dispose();}
});
