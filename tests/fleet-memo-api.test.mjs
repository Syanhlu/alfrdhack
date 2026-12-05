import { sellerHeaders } from './seller-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import gateway from '../api/fleet-memos.mjs';

test('the seller memo gateway reads state and only forwards the fixed publish action',async t=>{
  const oldOrigin=process.env.STRAWBERRY_ORIGIN, oldToken=process.env.STRAWBERRY_TOKEN;
  process.env.STRAWBERRY_ORIGIN='https://carrier.test';process.env.STRAWBERRY_TOKEN='example-token-for-local-test-fixture';
  t.after(()=>{for(const [key,val] of [['STRAWBERRY_ORIGIN',oldOrigin],['STRAWBERRY_TOKEN',oldToken]]){
    if(val===undefined)delete process.env[key];else process.env[key]=val;
  }});
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([String(url),options.method,options.body]);
    assert.equal(options.headers.Authorization,'Bearer '+process.env.STRAWBERRY_TOKEN);
    return Response.json({network:'devnet',exchange:null},{status:options.method==='POST'?202:200});
  });
  async function run(method,body,headers={},query={}) {
    let status;
    const res={setHeader(){},status(n){status=n;return this;},json(){}};
    await gateway({method,headers:{...sellerHeaders(t),host:'demo.test','x-forwarded-proto':'https','content-type':'application/json',...headers},query,body},res);return status;
  }
  assert.equal(await run('GET'),200);
  assert.equal(await run('POST',{action:'publish'},{origin:'https://other.test'}),403);
  assert.equal(await run('POST',{action:'publish',wallet:'different'}),400);
  assert.equal(await run('POST',{action:'publish'},{'content-type':'text/plain'}),415);
  assert.equal(await run('POST',{action:'publish'},{},{extra:'1'}),400);
  assert.equal(await run('POST',{action:'publish'},{origin:'https://demo.test'}),202);
  assert.deepEqual(calls,[['https://carrier.test/v1/fleet/memos','GET',undefined],['https://carrier.test/v1/fleet/memos','POST','{"action":"publish"}']]);
});
