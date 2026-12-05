import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import liveFleet from '../api/live-fleet.mjs';
import { payer, carrier, mint, piJourneyId } from '../lib/payments.mjs';
import { signPayload } from '../lib/telemetry.mjs';
import { readSensor } from '../carrier/sensor.mjs';

const piWallet = '2'.repeat(44);
const token = 'gateway-test-token'.repeat(2);
const keys = generateKeyPairSync('ed25519');
const privateKey = keys.privateKey.export({ type:'pkcs8', format:'der' }).toString('base64');
const publicKey = keys.publicKey.export({ type:'spki', format:'der' }).toString('base64');
const buyer = { id:'cwlt_demo', walletId:'privy_eb6tq0s42a31i2xh07lqczqy', publicKey:payer };
const passSignature = '2'.repeat(88);
const expectedSteps = ['fleet-selected','sent','received','sensors-read','response-ready','verified','logged'];

async function exercise(t, view, failure) {
  const settings = { STRAWBERRY_ORIGIN:'https://pi.example.test', STRAWBERRY_TOKEN:token,
    STRAWBERRY_PUBLIC_KEY:publicKey, PI_CARRIER_WALLET:piWallet, SDP_API_KEY:'test-only' };
  for (const [name,value] of Object.entries(settings)) {
    const original = process.env[name];
    process.env[name] = value;
    t.after(() => { if (original === undefined) delete process.env[name]; else process.env[name] = original; });
  }
  const calls = [], frames = [], headers = {};
  const response = { statusCode:200, ended:false, setHeader(name,value){ headers[name]=value; }, status(code){ this.statusCode=code; return this; },
    json(body){ this.body=body; this.ended=true; }, write(line){ assert.ok(line.endsWith('\n')); frames.push(JSON.parse(line)); },
    end(){ this.ended=true; } };
  let issuedRequest, signedEnvelope;
  t.mock.method(globalThis,'fetch',async (url, options) => {
    const parsed = new URL(url);
    calls.push(parsed.pathname);
    if (parsed.hostname === 'sdp-api-devnet.solana.com') {
      assert.equal(options.method,undefined,'gateway must never spend money');
      if (parsed.pathname === '/v1/wallets') return Response.json({ data:{ wallets:[buyer,{publicKey:piWallet,status:'active'}] } });
      assert.equal(parsed.pathname,'/v1/payments/transfers');
      const memo = 'cold-relay-pi-20261205-' + piJourneyId;
      assert.equal(parsed.searchParams.get('search'),memo);
      const rows = failure === 'unpaid' ? [] : [{id:'xfr_live',custodyWalletId:buyer.id,providerWalletId:buyer.walletId,
        source:payer,destination:piWallet,direction:'outbound',amount:'0.010000',token:mint,status:'finalized',signature:passSignature,memo}];
      return Response.json({data:rows,meta:{hasMore:false}});
    }
    if (parsed.hostname === 'api.devnet.solana.com') {
      const rpc = JSON.parse(options.body);
      assert.equal(rpc.method,'getTransaction');
      assert.equal(rpc.params[0],passSignature); assert.equal(rpc.params[1].commitment,'finalized');
      const balance = (owner,amount) => ({owner,mint,uiTokenAmount:{amount,decimals:6}});
      const tx={slot:512,blockTime:12345,transaction:{signatures:[passSignature]},meta:{err:null,fee:5000,
        preTokenBalances:[balance(payer,'10000')],postTokenBalances:[balance(piWallet,'10000')]}};
      return Response.json({jsonrpc:'2.0',id:1,result:failure === 'pending' ? null : tx});
    }
    assert.equal(parsed.origin,settings.STRAWBERRY_ORIGIN);
    assert.equal(options.headers.Authorization,'Bearer '+token);
    assert.equal(options.redirect,'error'); assert.equal(options.method,'POST');
    const body=JSON.parse(options.body);
    if (parsed.pathname === '/v1/fleet/read') {
      assert.deepEqual(frames.map(frame=>frame.step),expectedSteps.slice(0,2));
      issuedRequest = body;
      const now = Date.now(), at=new Date(now).toISOString();
      const payload = { v:1,source:'strawberry-pi',simulated:true,...body,
        settlementWallet:failure === 'wallet' ? carrier : piWallet,
        events:['received','sensors-read','response-ready'].map(step=>({step,at})),
        readings:body.tripIds.map(id=>readSensor(id,now)) };
      if (view === 'journey') {
        payload.historyMode='simulated-reconstruction';
        payload.history=[40,30,20,10,0].map(age=>readSensor('TRK-072',now-age*1000));
      }
      signedEnvelope = {payload,...signPayload(payload,privateKey)};
      if (failure === 'tampered') payload.readings[0].temp++;
      return Response.json(signedEnvelope);
    }
    assert.equal(parsed.pathname,'/v1/fleet/log');
    assert.deepEqual(frames.map(frame=>frame.step),expectedSteps.slice(0,-1));
    assert.equal(body.requestId,issuedRequest.requestId); assert.equal(body.signature,signedEnvelope.signature);
    assert.match(body.summary,/TRK-072.*°C, door/);
    return Response.json({requestId:failure === 'log' ? 'wrong' : body.requestId, loggedAt:new Date().toISOString()});
  });
  await liveFleet({method:'POST',headers:{'content-type':'application/json'},body:{view}},response);
  assert.ok(response.ended);
  return { calls, frames, headers, response, issuedRequest };
}

for (const view of ['fleet','journey']) {
  test(view+' streams verified Pi events in order and completes only after the matching log receipt',async t => {
    const {calls,frames,headers,response,issuedRequest}=await exercise(t,view);
    assert.equal(response.statusCode,200); assert.match(headers['Content-Type'],/^application\/x-ndjson/);
    assert.deepEqual(calls,view === 'fleet' ? ['/v1/fleet/read','/v1/fleet/log'] :
      ['/v1/wallets','/v1/payments/transfers','/','/v1/fleet/read','/v1/fleet/log']);
    assert.deepEqual(frames.slice(0,-1).map(frame=>frame.step),expectedSteps);
    const complete=frames.at(-1);
    assert.equal(complete.type,'complete'); assert.equal(complete.verified,true); assert.equal(complete.simulated,true);
    assert.deepEqual(complete.readings.map(row=>row.tripId),view === 'fleet' ? ['TRK-071','TRK-072'] : ['TRK-072']);
    assert.equal(complete.history?.length,view === 'fleet' ? undefined : 5);
    assert.ok(frames.every(frame=>frame.requestId===issuedRequest.requestId));
    assert.equal(complete.loggedAt,frames.at(-2).at);
  });
}

for (const state of ['unpaid','pending']) {
  test(state+' journey does not request private readings or submit a payment',async t=>{
    const {calls,response,frames}=await exercise(t,'journey',state);
    assert.deepEqual(frames,[]); assert.equal(response.statusCode,state === 'unpaid' ? 402 : 409);
    assert.deepEqual(calls,state === 'unpaid' ? ['/v1/wallets','/v1/payments/transfers'] : ['/v1/wallets','/v1/payments/transfers','/']);
  });
}
for (const failure of ['wallet','tampered','log']) {
  test(failure+' prevents completion and prevents emission of unverified readings',async t=>{
    const {calls,frames}=await exercise(t,'fleet',failure);
    const logAttempted = failure === 'log';
    assert.deepEqual(frames.slice(0,-1).map(frame=>frame.step),logAttempted ? expectedSteps.slice(0,-1) : expectedSteps.slice(0,2));
    assert.deepEqual(calls,logAttempted ? ['/v1/fleet/read','/v1/fleet/log'] : ['/v1/fleet/read']);
    assert.equal(frames.at(-1).type,'error'); assert.ok(frames.every(frame=>!('readings' in frame)));
  });
}
