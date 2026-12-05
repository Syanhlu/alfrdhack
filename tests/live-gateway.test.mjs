import { sellerHeaders } from './seller-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import liveFleet from '../api/live-fleet.mjs';
import { payer, carrier, mint, piJourneyId } from '../lib/payments.mjs';
import { signPayload } from '../lib/telemetry.mjs';
import { readSensor } from '../carrier/sensor.mjs';
import { sensorIdFor, sensorMessageFor } from '../carrier/protocol.mjs';
import { fleetRoutes } from '../public/fleet-routes.mjs';

const piWallet = '2'.repeat(44);
const token = 'gateway-test-token'.repeat(2);
const keys = generateKeyPairSync('ed25519');
const privateKey = keys.privateKey.export({ type:'pkcs8', format:'der' }).toString('base64');
const publicKey = keys.publicKey.export({ type:'spki', format:'der' }).toString('base64');
const buyer = { id:'cwlt_demo', walletId:'privy_eb6tq0s42a31i2xh07lqczqy', publicKey:payer };
const passSignature = '2'.repeat(88);
const expectedSteps = ['fleet-selected','sent','received','sensors-read','response-ready','verified','logged'];

function traceSteps(view,version=2) {
  if (view === 'fleet' && version === 3) {
    const batch = [...Array(10).fill('sensor-request'),...Array(10).fill('sensor-reply')];
    return [...expectedSteps.slice(0,3),...Array(5).fill(batch).flat(),...expectedSteps.slice(3)];
  }
  const ids = view === 'journey' ? ['TRK-072'] : ['TRK-071','TRK-072'];
  const sensorSteps = ids.flatMap(()=>['sensor-request','sensor-reply']);
  return version === 1 ? expectedSteps : [...expectedSteps.slice(0,3),...sensorSteps,...expectedSteps.slice(3)];
}

async function exercise(t, view, failure, version=2) {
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
    if (parsed.pathname === '/v1/fleet/read-stream') {
      assert.deepEqual(frames.map(frame=>frame.step),expectedSteps.slice(0,2));
      issuedRequest = body;
      const {requestId} = body;
      const start = Date.now(), iso = ms => new Date(ms).toISOString();
      const batchSize = body.tripIds.length > 2 ? 10 : 1;
      const sensorCalls = body.tripIds.map((tripId,i)=>({
        tripId, sensorId:sensorIdFor(tripId), message:sensorMessageFor(body),
        startedAt:iso(start+500*Math.floor(i/batchSize)), finishedAt:iso(start+500*(Math.floor(i/batchSize)+1)), durationMs:500,
      }));
      const finished = Date.parse(sensorCalls.at(-1).finishedAt);
      const payload = {v:1,source:'strawberry-pi',simulated:true,...body,sensorCalls,
        settlementWallet:failure === 'wallet' ? carrier : piWallet,
        events:[{step:'received',at:iso(start),durationMs:1},{step:'sensors-read',at:iso(finished),durationMs:finished-start},
          {step:'response-ready',at:iso(finished),durationMs:0}],
        readings:sensorCalls.map(c=>readSensor(c.tripId,Date.parse(c.finishedAt),body.positions))};
      if (view === 'journey') {
        payload.historyMode='simulated-reconstruction';
        payload.history=[40,30,20,10,0].map(age=>readSensor('TRK-072',finished-age*1000,body.positions));
      }
      signedEnvelope = {payload,...signPayload(payload,privateKey)};
      if (failure === 'tampered') payload.readings[0].temp++;
      const stream=[{type:'received',requestId,at:iso(start),durationMs:1}];
      for (let offset=0; offset<sensorCalls.length; offset+=batchSize) {
        const batch=sensorCalls.slice(offset,offset+batchSize);
        for (const c of batch) stream.push({type:'sensor-start',requestId,tripId:c.tripId,sensorId:c.sensorId,message:c.message,at:c.startedAt});
        for (const c of batch.reverse()) stream.push({type:'sensor-read',requestId,tripId:c.tripId,sensorId:c.sensorId,message:c.message,at:c.finishedAt,durationMs:c.durationMs});
      }
      if (failure==='duplicate') stream.splice(2,0,stream[1]);
      if(failure==='timing') stream[2].durationMs++;
      if(failure==='order') [stream[1],stream[2]]=[stream[2],stream[1]];
      if(failure==='missing') stream.pop();
      stream.push({type:'envelope',requestId,envelope:signedEnvelope});
      return new Response(stream.map(e=>JSON.stringify(e)).join('\n')+'\n',{headers:{'Content-Type':'application/x-ndjson'}});
    }
    assert.equal(parsed.pathname,'/v1/fleet/log');
    assert.deepEqual(frames.map(frame=>frame.step),traceSteps(view,version).slice(0,-1));
    assert.equal(body.requestId,issuedRequest.requestId); assert.equal(body.signature,signedEnvelope.signature);
    if (issuedRequest.tripIds.length>2) assert.match(body.summary,/^50 trucks checked\./);
    else assert.match(body.summary,/TRK-072.*°C, door/);
    assert.ok(body.summary.length <= 512);
    return Response.json({requestId:failure === 'log' ? 'wrong' : body.requestId, loggedAt:new Date().toISOString()});
  });
  await liveFleet({method:'POST',headers:{...sellerHeaders(t),'content-type':'application/json',accept: version === 1 ? 'application/x-ndjson' : 'application/x-ndjson; version='+version},body:{view}},response);
  assert.ok(response.ended);
  return { calls, frames, headers, response, issuedRequest };
}

for (const view of ['fleet','journey']) {
  test(view+' v3 returns signed simulated coordinates for every requested truck after logging',async t=>{
    const {frames,issuedRequest}=await exercise(t,view,undefined,3);
    const complete=frames.at(-1);
    assert.equal(complete.type,'complete');
    const expected=view==='fleet' ? fleetRoutes.map(route=>route.id) : ['TRK-072'];
    assert.equal(expected.length,view==='fleet'?50:1);
    assert.deepEqual(issuedRequest.tripIds,expected);
    assert.deepEqual(complete.readings.map(row=>row.tripId),expected);
    assert.ok(complete.readings.every(row=>Number.isFinite(row.position.lat) && Number.isFinite(row.position.lon)));
    assert.deepEqual(frames.slice(0,-1).map(frame=>frame.step),traceSteps(view,3));
    assert.deepEqual(new Set(frames.filter(row=>row.step==='sensor-reply').map(row=>row.tripId)),new Set(expected));
  });
  test(view+' streams verified Pi events in order and completes only after the matching log receipt',async t => {
    const {calls,frames,headers,response,issuedRequest}=await exercise(t,view);
    assert.equal(response.statusCode,200); assert.match(headers['Content-Type'],/^application\/x-ndjson/);
    assert.deepEqual(calls,view === 'fleet' ? ['/v1/fleet/read-stream','/v1/fleet/log'] :
      ['/v1/wallets','/v1/payments/transfers','/','/v1/fleet/read-stream','/v1/fleet/log']);
    assert.deepEqual(frames.slice(0,-1).map(frame=>frame.step),traceSteps(view));
    assert.ok(frames.slice(0,-1).every(frame=>Number.isInteger(frame.durationMs) && frame.durationMs >= 0));
    assert.ok(Number.isInteger(frames.at(-1).gatewayDurationMs) && frames.at(-1).gatewayDurationMs >= 0);
    assert.equal(frames[1].message,issuedRequest.message);
    if(view==='journey') {
      assert.equal(frames[0].accessReference,'cold-relay-pi-20261205-'+piJourneyId);
      assert.ok(Number.isInteger(frames[0].accessDurationMs) && frames[0].accessDurationMs>=0);
      assert.ok(issuedRequest.message.includes(frames[0].accessReference));
    } else assert.equal(frames[0].accessDurationMs,undefined);
    assert.deepEqual(frames.filter(f=>f.step==='sensor-reply').map(f=>[f.sensorId,f.durationMs]),
      issuedRequest.tripIds.map(id=>[sensorIdFor(id),500]));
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
for (const failure of ['wallet','tampered','log','timing','order','missing','duplicate']) {
  test(failure+' prevents completion and prevents emission of unverified readings',async t=>{
    const {calls,frames}=await exercise(t,'fleet',failure);
    const logAttempted = failure === 'log';
    const steps = frames.filter(f=>f.type==='step').map(f=>f.step);
    if(logAttempted) assert.deepEqual(steps,traceSteps('fleet').slice(0,-1));
    else assert.ok(!steps.some(s=>['sensors-read','response-ready','verified','logged'].includes(s)));
    assert.deepEqual(calls,logAttempted ? ['/v1/fleet/read-stream','/v1/fleet/log'] : ['/v1/fleet/read-stream']);
    assert.equal(frames.at(-1).type,'error'); assert.ok(frames.every(frame=>!('readings' in frame)));
  });
}

test('older fleet clients retain the original seven stages with the upgraded carrier',async t=>{
  const {frames}=await exercise(t,'fleet',undefined,1);
  assert.deepEqual(frames.filter(f=>f.type==='step').map(f=>f.step),expectedSteps);
  assert.equal(frames.at(-1).verified,true);
});
