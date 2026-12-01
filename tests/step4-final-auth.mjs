import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyIdToken} from '../worker/auth.mjs';

const env={FIREBASE_PROJECT:'verified-fixture',ENVIRONMENT:'production'};
const seconds=1760000000;
const {privateKey,publicKey}=await crypto.subtle.generateKey({
  name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'
},false,['sign','verify']);
const alternate=await crypto.subtle.generateKey({
  name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'
},false,['sign','verify']);
const claims={iss:'https://securetoken.google.com/verified-fixture',aud:'verified-fixture',sub:'officer',
  exp:seconds+300,iat:seconds-1,auth_time:seconds-2,firebase:{sign_in_provider:'google.com'}};
const options={resolveKey:async kid=>{assert.equal(kid,'fixture');return publicKey;},now:seconds*1000};

async function sign(overrides={},signingKey=privateKey){
  const body=[{alg:'RS256',kid:'fixture'},{...claims,...overrides}].map(value=>Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  const signature=Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',signingKey,Buffer.from(body))).toString('base64url');
  return body+'.'+signature;
}

test('production verifier accepts a valid RSA signature and rejects forged signatures',async()=>{
  assert.equal((await verifyIdToken(await sign(),env,options)).sub,'officer');
  await assert.rejects(verifyIdToken(await sign({},alternate.privateKey),env,options),{status:401});
});

for(const [name,override] of [
  ['expired token',{exp:seconds-1}],['wrong audience',{aud:'other'}],
  ['wrong issuer',{iss:'https://securetoken.google.com/other'}],
  ['empty subject',{sub:''}],['future issue time',{iat:seconds+120}],
  ['unapproved authentication provider',{firebase:{sign_in_provider:'anonymous'}}]
]){
  test('production verifier rejects '+name,async()=>{
    await assert.rejects(verifyIdToken(await sign(override),env,options),{status:401});
  });
}

test('production verifier rejects unsigned emulator-shaped tokens',async()=>{
  const body=[{alg:'none'},claims].map(value=>Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  await assert.rejects(verifyIdToken(body+'.',env,options),{status:401});
});
