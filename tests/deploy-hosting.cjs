const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {test}=require('node:test');
const {verifyHostingSite,verifyServedAssets}=require('../staging/deploy-hosting.mjs');

const target={hostingSite:'ssg-operate-v2-staging',origin:'https://ssg-operate-v2-staging.web.app'};
const site={name:'projects/staging/sites/'+target.hostingSite,defaultUrl:target.origin};
const revision='a'.repeat(40);
const files=[['video-backgrounds/Sample Clip.mp4',createHash('sha256').update('fixture').digest('hex')]];

test('Hosting site and canonical origin must both match the explicit target',()=>{
  verifyHostingSite({status:'success',result:{sites:[site]}},target);
  assert.throws(()=>verifyHostingSite({status:'success',result:[{...site,defaultUrl:'https://other.web.app'}]},target));
  assert.throws(()=>verifyHostingSite({status:'success',result:[{...site,name:'projects/staging/sites/other'}]},target));
});

test('served asset verification checks bytes and rejects missing files and HTML fallback',async()=>{
  await verifyServedAssets(target.origin,revision,files,(url,options)=>{
    assert.equal(url.href,target.origin+'/video-backgrounds/Sample%20Clip.mp4?revision='+revision);
    assert.equal(options.redirect,'error');
    return new Response('fixture');
  });
  await assert.rejects(verifyServedAssets(target.origin,revision,files,()=>new Response('missing',{status:404})),/HTTP 404/);
  await assert.rejects(verifyServedAssets(target.origin,revision,files,()=>new Response('<html>fallback</html>')),/SHA-256 mismatch/);
});
