import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { Readable } from 'node:stream';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCarrierServer } from '../carrier/server.mjs';
import { verifyCarrierResponse, validRequest } from '../carrier/protocol.mjs';
import { readSensor } from '../carrier/sensor.mjs';
import { fleetRoutes, positionAt } from '../public/fleet-routes.mjs';

const token = 'test-only-carrier-token'.repeat(2);
const settlementWallet = 'ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN';
const keys = generateKeyPairSync('ed25519');
const signingKey = keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const pinned = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const makeRequest = (view, ids) => ({ requestId: randomUUID(), requestedAt: new Date().toISOString(), tripIds: ids, view });

test('ten minutes of five-second samples repeat smoothly for all 50 trucks', () => {
  const start = Date.UTC(2026, 11, 5, 12, 0, 0);
  const sample = (id, seconds) => readSensor(id, start + seconds * 1000);
  for (const {id} of fleetRoutes) {
    let previous = sample(id, -5);
    const temperatures = new Set();
    for (let seconds = 0; seconds < 600; seconds += 5) {
      const reading = sample(id, seconds);
      const nextCycle = sample(id, seconds + 600);
      assert.equal(nextCycle.temp, reading.temp);
      assert.equal(nextCycle.door, reading.door);
      assert.ok(Math.abs(reading.temp - previous.temp) <= 0.6);
      temperatures.add(reading.temp);
      previous = reading;
    }
    assert.ok(temperatures.size > 10);
  }
  assert.equal(sample('TRK-071',285).door,'open');
  assert.equal(sample('TRK-071',300).door,'closed');
  assert.equal(sample('TRK-071',300).temp,7.8);
  assert.equal(sample('TRK-072',300).temp,7.8);
  assert.ok(sample('TRK-071',320).temp < 7.8);
  assert.ok(sample('TRK-072',320).temp > 7.8);
  assert.equal(sample('TRK-072',320).door,'closed');
});

test('Pi processes a scoped fleet or journey request, signs the local sample, and persists one agent log', async t => {
  const stateDir = mkdtempSync(join(tmpdir(), 'strawberry-service-'));
  t.after(() => rmSync(stateDir, {recursive:true,force:true}));
  let pulls = 0;
  function serve() {
    const server = createCarrierServer({ token, signingKey, settlementWallet, stateDir, waitForSensor:async () => {}, sensor(id, now) { pulls++; return readSensor(id,now); } });
    return (url, body, headers={}) => new Promise(resolve => {
      const req = Readable.from([Buffer.from(JSON.stringify(body))]);
      Object.assign(req, { method:'POST', url, headers:{ 'content-type':'application/json', authorization:'Bearer '+token, ...headers } });
      let status;
      server.emit('request', req, { writeHead(code) { status=code; }, end(value) { resolve({ status, data:JSON.parse(value) }); } });
    });
  }
  const request = makeRequest('fleet',['TRK-071','TRK-072']);
  const post = serve();
  assert.equal((await post('/v1/fleet/read',request,{authorization:'Bearer wrong'})).status,401);
  assert.equal(pulls,0);
  const response = await post('/v1/fleet/read',request);
  assert.equal(response.status,200);
  const payload = verifyCarrierResponse(response.data,request,pinned);
  assert.deepEqual(payload.readings.map(s=>s.tripId),request.tripIds);
  assert.equal(payload.history,undefined); assert.equal(payload.settlementWallet,settlementWallet);
  assert.equal(pulls,2);
  assert.deepEqual((await post('/v1/fleet/read',request)).data,response.data);
  assert.equal(pulls,2);
  const changed = structuredClone(response.data); changed.payload.readings[0].temp++;
  assert.throws(()=>verifyCarrierResponse(changed,request,pinned),/signature/i);
  assert.throws(()=>verifyCarrierResponse(response.data,{...request,requestId:randomUUID()},pinned));
  assert.throws(()=>verifyCarrierResponse(response.data,request,'another-key'));
  assert.equal((await post('/v1/fleet/read',{...request,tripIds:['TRK-071']})).status,409);
  assert.equal((await post('/v1/fleet/read',{...request,view:'journey'})).status,400);

  const req2 = makeRequest('journey',['TRK-072']);
  const journey = await post('/v1/fleet/read',req2);
  const history = verifyCarrierResponse(journey.data,req2,pinned).history;
  assert.equal(history.length,5); assert.deepEqual(history.at(-1),journey.data.payload.readings[0]);
  assert.equal(Date.parse(history.at(-1).at) - Date.parse(history[0].at),40000);
  const log={requestId:request.requestId,signature:response.data.signature,summary:'Two simulated temperature probes checked.'};
  assert.equal((await post('/v1/fleet/log',{...log,signature:journey.data.signature})).status,409);
  const receipt=await post('/v1/fleet/log',log);
  assert.equal(receipt.status,200); assert.equal(receipt.data.requestId,request.requestId);
  assert.deepEqual(await post('/v1/fleet/log',log),receipt);
  assert.equal((await post('/v1/fleet/log',{...log,summary:'Changed summary'})).status,409);
  appendFileSync(join(stateDir,'agent.jsonl'),'{"partial":');
  const restarted = serve(); assert.deepEqual(await restarted('/v1/fleet/log',log),receipt);
  assert.equal((await restarted('/v1/fleet/read',request)).status,409);
  const saved=readFileSync(join(stateDir,'agent.jsonl'),'utf8').trim().split('\n');
  assert.equal(saved.length,1); assert.equal(JSON.parse(saved[0]).summary,log.summary);
});

test('stale requests, duplicate trucks, unknown sensors and attempts to request free journey history are rejected', () => {
  const req=makeRequest('fleet',['TRK-071','TRK-072']);
  for (const patch of [{tripIds:[]},{tripIds:['TRK-072','TRK-072']},{tripIds:['TRK-999']},{url:'http://other'},
    {view:'journey',tripIds:['TRK-071']},{requestedAt:'2020-01-01T00:00:00.000Z'},{requestId:'x'}]) {
    assert.equal(validRequest({...req,...patch}),false);
  }
});

test('a full Pi sweep polls ten radios at a time and signs all fifty sampled positions', async t => {
  const stateDir=mkdtempSync(join(tmpdir(),'strawberry-fleet-'));
  t.after(()=>rmSync(stateDir,{recursive:true,force:true}));
  let active=0, peak=0;
  const server=createCarrierServer({token,signingKey,settlementWallet,stateDir,async waitForSensor(){
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
  }});
  const ids=fleetRoutes.map(route=>route.id);
  assert.equal(ids.length,50);
  const request={...makeRequest('fleet',ids),message:'Poll all trucks and their simulated GPS',positions:true};
  const frames=[];
  await new Promise(resolve=>{
    const req=Readable.from([Buffer.from(JSON.stringify(request))]);
    Object.assign(req,{method:'POST',url:'/v1/fleet/read-stream',headers:{authorization:'Bearer '+token,'content-type':'application/json'}});
    server.emit('request',req,{writeHead(code){assert.equal(code,200);},write(line){frames.push(JSON.parse(line));},end:resolve});
  });
  assert.equal(peak,10); assert.equal(active,0);
  assert.equal(frames.filter(frame=>frame.type==='sensor-read').length,50);
  const envelope=frames.at(-1).envelope;
  const payload=verifyCarrierResponse(envelope,request,pinned);
  assert.deepEqual(payload.readings.map(row=>row.tripId),ids);
  for (const [i,row] of payload.readings.entries()) {
    const {lat,lon}=positionAt(fleetRoutes[i],Date.parse(row.at));
    assert.deepEqual(row.position,{lat,lon});
  }
  const malformed=structuredClone(envelope);
  malformed.payload.readings[49].position.lat=100;
  malformed.signature=sign(null,Buffer.from(JSON.stringify(malformed.payload)),keys.privateKey).toString('base64');
  assert.throws(()=>verifyCarrierResponse(malformed,request,pinned),/readings/);
});

test('Pi streams each simulated poll before completing it; retries share the signed result', async t => {
  const stateDir = mkdtempSync(join(tmpdir(),'strawberry-timing-'));
  t.after(() => rmSync(stateDir,{recursive:true,force:true}));
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const waits = [];
  const server = createCarrierServer({token, signingKey, settlementWallet, stateDir, waitForSensor(id) {
    waits.push(id); return (id === 'TRK-071' ? first : second).promise;
  }});
  const request = {...makeRequest('fleet',['TRK-071','TRK-072']), message:'Request fresh fleet readings'};
  function stream(body) {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{method:'POST',url:'/v1/fleet/read-stream',headers:{'content-type':'application/json',authorization:'Bearer '+token}});
    const done = Promise.withResolvers(), events = [], firstSent = Promise.withResolvers(), secondSent = Promise.withResolvers();
    let status;
    server.emit('request',req,{
      writeHead(code){status=code;},write(line){
        const e=JSON.parse(line); events.push(e);
        if(e.type==='sensor-start') (e.tripId==='TRK-071' ? firstSent : secondSent).resolve();
      },end(){done.resolve({status,events});},
    });
    return {events, firstSent:firstSent.promise, secondSent:secondSent.promise, done:done.promise};
  }
  const a = stream(request);
  await a.firstSent;
  assert.deepEqual(a.events.map(e=>e.type),['received','sensor-start']);
  assert.deepEqual(waits,['TRK-071']);
  const follower = stream(request);
  assert.equal((await stream({...request,message:'Different request message'}).done).status,409);
  first.resolve();
  await a.secondSent;
  assert.deepEqual(a.events.map(e=>e.type),['received','sensor-start','sensor-read','sensor-start']);
  second.resolve();
  const completed = await a.done;
  assert.equal(completed.status,200);
  assert.deepEqual(completed,await follower.done);
  assert.deepEqual(waits,request.tripIds);
  assert.deepEqual(completed.events.map(e=>e.type),['received','sensor-start','sensor-read','sensor-start','sensor-read','envelope']);
  const envelope = completed.events.at(-1).envelope;
  const payload = verifyCarrierResponse(envelope,request,pinned);
  assert.deepEqual(payload.sensorCalls.map(c=>c.sensorId),['probe-071','probe-072']);
  for (const [i, call] of payload.sensorCalls.entries()) {
    assert.equal(call.startedAt,completed.events[1+2*i].at);
    assert.equal(call.finishedAt,completed.events[2+2*i].at);
    assert.equal(call.message,completed.events[1+2*i].message);
    assert.equal(call.durationMs,completed.events[2+2*i].durationMs);
    assert.equal(Number.isInteger(call.durationMs),true);
  }
  assert.throws(()=>verifyCarrierResponse(envelope,{...request,message:'Different signed instruction'},pinned));
  const changed = structuredClone(envelope);
  changed.payload.sensorCalls[0].durationMs += 10;
  assert.throws(()=>verifyCarrierResponse(changed,request,pinned),/signature/i);
  for (const message of [undefined,'','X'.repeat(257),'a\nb']) {
    assert.equal((await stream({...request,requestId:randomUUID(),message}).done).status,400);
  }
});

test('a simulated sensor failure ends the stream before a signed response exists',async t=>{
  const stateDir=mkdtempSync(join(tmpdir(),'strawberry-offline-'));
  t.after(()=>rmSync(stateDir,{recursive:true,force:true}));
  const server=createCarrierServer({token,signingKey,settlementWallet,stateDir,waitForSensor:async()=>{throw Error('fixture offline');}});
  const request={...makeRequest('fleet',['TRK-071']),message:'Check the fleet'};
  const frames=[];
  await new Promise(resolve=>{
    const req=Readable.from([Buffer.from(JSON.stringify(request))]);
    Object.assign(req,{method:'POST',url:'/v1/fleet/read-stream',headers:{authorization:'Bearer '+token,'content-type':'application/json'}});
    server.emit('request',req,{writeHead(code){assert.equal(code,200);},write(line){frames.push(JSON.parse(line));},end:resolve});
  });
  assert.deepEqual(frames.map(f=>f.type),['received','sensor-start','error']);
});
