import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCarrierServer } from '../carrier/server.mjs';
import { verifyCarrierResponse, validRequest } from '../carrier/protocol.mjs';
import { readSensor } from '../carrier/sensor.mjs';

const token = 'test-only-carrier-token'.repeat(2);
const settlementWallet = 'ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN';
const keys = generateKeyPairSync('ed25519');
const signingKey = keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const pinned = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const makeRequest = (view, ids) => ({ requestId: randomUUID(), requestedAt: new Date().toISOString(), tripIds: ids, view });

test('Pi processes a scoped fleet or journey request, signs the local sample, and persists one agent log', async t => {
  const stateDir = mkdtempSync(join(tmpdir(), 'strawberry-service-'));
  t.after(() => rmSync(stateDir, {recursive:true,force:true}));
  let pulls = 0;
  function serve() {
    const server = createCarrierServer({ token, signingKey, settlementWallet, stateDir, sensor(id, now) { pulls++; return readSensor(id,now); } });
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
