import test from 'node:test';
import assert from 'node:assert/strict';
import session from '../api/seller-session.mjs';
import {isSeller,sellerCookie} from '../lib/seller-session.mjs';
import live from '../api/live-fleet.mjs';
import memos from '../api/fleet-memos.mjs';
import history from '../api/fleet-history.mjs';
import feed from '../api/feed.mjs';
import trips from '../api/trips.mjs';
import {sellerHeaders} from './seller-fixture.mjs';

const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(body){this.body=body;}});
test('seller sign-in checks origin and secret, issues a scoped expiring cookie, and clears it on logout',t=>{
  sellerHeaders(t);
  const attempt=(method,password,origin='https://cold.example',cookie='')=>{
    const res=response();
    session({method,headers:{host:'cold.example','x-forwarded-proto':'https',origin,cookie,'content-type':'application/json'},body:{password}},res);
    return res;
  };
  const pass=process.env.SELLER_PASSWORD;
  assert.equal(attempt('GET').body.authenticated,false);
  assert.equal(attempt('POST',pass,'https://other.example').code,403);
  assert.equal(attempt('POST','wrong').code,401);
  const signIn=attempt('POST',pass);
  assert.deepEqual(signIn.body,{authenticated:true});
  const setCookie=signIn.headers['Set-Cookie'],cookie=setCookie.split(';')[0];
  assert.match(setCookie,/HttpOnly; Secure; SameSite=Strict/);
  assert.ok(!cookie.includes(pass));
  assert.equal(attempt('GET',null,undefined,cookie).body.authenticated,true);
  assert.equal(isSeller({headers:{cookie:cookie.replace('=','=0')}}),false);
  assert.equal(isSeller({headers:{cookie:sellerCookie(Date.now()-9*3600000).split(';')[0]}}),false);
  assert.match(attempt('DELETE',null,undefined,cookie).headers['Set-Cookie'],/Max-Age=0/);
  process.env.SELLER_PASSWORD = 'new-demo-pass';
  assert.equal(isSeller({headers:{cookie}}),false);
  assert.equal(attempt('POST',pass).code,401);
  process.env.SELLER_PASSWORD = pass;
  for (const key of [undefined,'short']) {
    if (key === undefined) delete process.env.SELLER_SESSION_KEY;
    else process.env.SELLER_SESSION_KEY = key;
    assert.equal(isSeller({headers:{cookie}}),false);
    assert.equal(attempt('POST',pass).code,401);
  }
  process.env.SELLER_SESSION_KEY = 'restored-independent-test-signing-key';
  delete process.env.SELLER_PASSWORD;
  assert.equal(isSeller({headers:{cookie}}),false);
  assert.equal(attempt('POST',pass).code,401);
});

test('all raw sensor and memo gateways deny anonymous requests before contacting the carrier',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('unauthorized request reached an upstream'));
  for(const [handler,method] of [[live,'GET'],[live,'POST'],[memos,'GET'],[memos,'POST'],[history,'GET'],[feed,'GET'],[trips,'GET']]){
    const res=response(); await handler({method,headers:{},query:{}},res);
    assert.equal(res.code,401);
    assert.deepEqual(Object.keys(res.body),['message']);
    assert.match(res.headers['Cache-Control'],/no-store/);
  }
});
