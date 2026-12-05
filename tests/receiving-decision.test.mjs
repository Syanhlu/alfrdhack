import { sellerHeaders } from './seller-fixture.mjs';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import access from '../api/access.mjs';
import feed from '../api/feed.mjs';
import listTrips from '../api/trips.mjs';
import { asOf, trips } from '../lib/telemetry.mjs';
import { assessReceiving } from '../public/receiving-decision.js';

const brief = trips.find(t => t.id === 'TRK-071');
const sustained = trips.find(t => t.id === 'TRK-072');

function response() {
  return { setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
}

test('the seller archive lists the newest reading on both trucks', t => {
  const res = response();
  listTrips({ method: 'GET', headers:sellerHeaders(t) }, res);
  const comparable = res.data.trips.filter(t => t.accessMode);
  assert.deepEqual(comparable.map(t => t.id), ['TRK-071', 'TRK-072']);
  for (const trip of comparable) {
    assert.deepEqual(trip.samples, [{ at:'2026-12-05T11:59:00.000Z', temp:7.8 }]);
  }
  assert.equal(assessReceiving(...comparable), null);
  assert.equal(assessReceiving(brief, comparable[1]), null);
});

test('only sustained closed-door warming outranks a brief cooling spike, in either order', () => {
  const decision = assessReceiving(brief, sustained);
  assert.equal(decision.priorityId, 'TRK-072');
  assert.equal(decision.otherId, 'TRK-071');
  assert.equal(decision.riseMinutes, 40);
  assert.equal(decision.aboveMinutes, 20);
  assert.deepEqual(assessReceiving(sustained, brief), decision);
  const swappedLabels = assessReceiving({ ...brief, id:'TRK-072' }, { ...sustained, id:'TRK-071' });
  assert.equal(swappedLabels.priorityId, 'TRK-071');
});

test('ambiguous, incomplete and stale histories leave inspection order undecided', () => {
  for (const change of [
    trip => { trip.status = 'stale'; },
    trip => { trip.snapshotAt = '2026-12-05T12:30:00.000Z'; },
    trip => { trip.samples[5].door = 'open'; },
    trip => { delete trip.samples[5].door; },
    trip => { trip.samples.splice(5, 1); },
    trip => { trip.samples[3] = null; },
    trip => { trip.samples[5].temp = 9; },
    trip => { trip.samples[4].at = trip.samples[5].at; },
    trip => { trip.samples = structuredClone(brief.samples); },
    trip => { trip.destination = 'A different market'; },
  ]) {
    const copy = structuredClone(sustained);
    change(copy);
    assert.equal(assessReceiving(brief, copy), null);
  }
  assert.equal(assessReceiving(brief, brief), null);
});

test('included history can be opened or requested for purchase without any wallet call', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const original = process.env.TRIP_SIGNING_KEY;
  process.env.TRIP_SIGNING_KEY = privateKey.export({ type:'pkcs8', format:'der' }).toString('base64');
  t.after(() => {
    if (original === undefined) delete process.env.TRIP_SIGNING_KEY;
    else process.env.TRIP_SIGNING_KEY = original;
  });
  const fetchCalls = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected wallet call'); });
  for (const method of ['GET','POST']) {
    const res = response();
    const input = { tripId: brief.id };
    await access({ method, query: method === 'GET' ? input : {}, body: input, headers: { 'content-type':'application/json' } }, res);
    assert.equal(res.code, 200);
    assert.equal(res.data.status, 'included');
    assert.equal(res.data.price, '0.00');
    assert.equal(res.data.signature, undefined);
  }
  const res = response();
  await feed({ method:'GET', headers:sellerHeaders(t), query:{ tripId:brief.id } },res);
  assert.equal(res.code, 200);
  assert.equal(fetchCalls.mock.callCount(), 0);
  const { trip, simulated, signature } = res.data;
  assert.equal(trip.samples.length, 12);
  const check = () => verify(null, Buffer.from(JSON.stringify({ asOf, simulated, trip })), publicKey, Buffer.from(signature, 'base64'));
  assert.equal(check(), true);
  const altered = structuredClone(trip);
  altered.samples[9].door = 'closed';
  assert.equal(verify(null, Buffer.from(JSON.stringify({asOf, simulated, trip:altered})), publicKey, Buffer.from(signature,'base64')), false);
});
