import assert from 'node:assert/strict';
import {request} from 'node:https';
import {readFileSync} from 'node:fs';
import {targets} from './prepare.mjs';
const c=targets(JSON.parse(readFileSync(process.argv[2],'utf8')));
const health=await fetch(c.worker+'/health',{redirect:'error'});
assert.equal(health.status,200);
assert.deepEqual(await health.json(),{ok:true,environment:'staging'});
console.log('PASS staging health');
for(const [origin,status] of [[c.origin,204],['https://invalid.example',403],[null,403]]){
  const response=await fetch(c.worker+'/programs/stage-sequence/checkpoint',{method:'OPTIONS',redirect:'error',
    headers:{...(origin?{Origin:origin}:{}),'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization'}});
  assert.equal(response.status,status);
  assert.equal(response.headers.get('access-control-allow-origin'),status===204?c.origin:null);
}
console.log('PASS staging CORS');
for(const [origin,status] of [[c.origin,401],['https://invalid.example',403],[null,403]]){
  const result=await new Promise((resolve,reject)=>{
    const probe=request(c.worker+'/programs/stage-sequence/socket',{
      timeout:10000,headers:{Upgrade:'websocket',Connection:'upgrade','Sec-WebSocket-Version':'13',
        'Sec-WebSocket-Key':'dGhlIHNhbXBsZSBub25jZQ==','Sec-WebSocket-Protocol':'ssg-live-v1, invalid.token.sig',
        ...(origin?{Origin:origin}:{})}
    },response=>{response.resume();resolve(response.statusCode);});
    probe.on('timeout',()=>probe.destroy(Error('Probe timed out')));
    probe.on('upgrade',(_response,socket)=>{socket.destroy();resolve(101);});
    probe.on('error',reject);
    probe.end();
  });
  assert.equal(result,status);
}
console.log('PASS WebSocket origin and invalid-token rejection');
