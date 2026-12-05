import { sellerHeaders } from './seller-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { inspectAnchor, from58, memoPrefix, memoProgram, publishedGroup, to58 } from '../lib/anchors.mjs';
import { signedBatch, fingerprint, verifyPublishedInput } from '../lib/batches.mjs';
import { trips } from '../lib/telemetry.mjs';
import { carrier, payer } from '../lib/payments.mjs';
import anchors, { getBatchProof } from '../api/anchors.mjs';
import feed from '../api/feed.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = privateKey.export({ format:'der', type:'pkcs8' }).toString('base64');
const trip = trips.find(t => t.id === 'TRK-071');
const signature = to58(Buffer.alloc(64, 12));
function response() { return { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { this.data = d; } }; }
test('per-journey carrier signatures bind the sequence, readings and door state, including the last mile', () => {
  for (const t of trips.filter(t => t.accessMode)) {
    const parts = [1,2,3,4,5].map(n => signedBatch(t,n,key));
    assert.deepEqual(parts.slice(0,3).flatMap(s => s.payload.samples),t.samples);
    assert.equal(parts[3].payload.samples.at(-1).at,'2026-12-05T12:09:00.000Z');
    assert.equal(parts[4].payload.samples.at(-1).at,t.eta);
    assert.equal(parts[4].payload.samples.at(-1).door,'open');
    for (const batch of parts) {
      const check = b => verify(null, Buffer.from(JSON.stringify(b.payload)), publicKey, Buffer.from(b.signature,'base64'));
      assert.ok(check(batch));
      const copy = structuredClone(batch); copy.payload.samples[0].temp += 0.1;
      assert.equal(check(copy),false);
      assert.notEqual(fingerprint(copy),fingerprint(batch));
      const moved = { ...batch, payload: { ...batch.payload, batch: batch.payload.batch + 1 } };
      assert.equal(check(moved),false);
    }
  }
});
test('finalized devnet evidence requires the exact Memo program, authorized signer, trip, sequence and fingerprint', () => {
  const digest = fingerprint(signedBatch(trip,2,key));
  const ix = {programIdIndex:1,accounts:[0],data:to58(Buffer.from(memoPrefix(trip.id,2)+digest))};
  const tx = {slot:18,blockTime:120,meta:{err:null},transaction:{signatures:[signature],message:{
    header:{numRequiredSignatures:1},accountKeys:[carrier,memoProgram],instructions:[ix]}}};
  assert.equal(inspectAnchor(tx,signature,trip.id,2).digest,digest);
  assert.equal(inspectAnchor(null,signature,trip.id,2).status,'pending');
  assert.throws(()=>inspectAnchor(tx,signature,'TRK-072',2)); assert.throws(()=>inspectAnchor(tx,signature,trip.id,3));
  for (const change of [
    t=>{t.meta.err='failed';},t=>{t.transaction.signatures[0]='unknown';},t=>{t.transaction.message.accountKeys[0]='other';},
    t=>{t.transaction.message.accountKeys[1]='other';},t=>{t.transaction.message.instructions[0].accounts=[];},
    t=>{t.transaction.message.instructions[0].data=to58(Buffer.from(memoPrefix(trip.id,2)+'abc'));},
  ]) { const altered=structuredClone(tx); change(altered); assert.throws(()=>inspectAnchor(altered,signature,trip.id,2)); }
  for (const bytes of [Buffer.alloc(64),Buffer.from([0,1,2]),Buffer.from([255])]) assert.deepEqual(from58(to58(bytes)),bytes);
});
test('group endpoint accepts valid included access and rejects invalid groups before contacting a wallet',async t=>{
  t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected wallet request');});
  const previous=process.env.TRIP_SIGNING_KEY;process.env.TRIP_SIGNING_KEY=key;
  try {
    for(const n of ['0','6','01',['2']]) {
      const res=response();await feed({method:'GET',headers:sellerHeaders(t),query:{tripId:trip.id,batch:n}},res);assert.equal(res.code,400);
    }
    const res=response();await feed({method:'GET',headers:sellerHeaders(t),query:{tripId:trip.id,batch:'4'}},res);
    assert.equal(res.code,200);assert.equal(res.data.payload.batch,4);
    const invalid=response();await anchors({method:'GET',query:{tripId:'TRK-999',batch:'1'}},invalid);assert.equal(invalid.code,400);
  } finally { if(previous===undefined) delete process.env.TRIP_SIGNING_KEY;else process.env.TRIP_SIGNING_KEY=previous; }
});


test('an unpaid journey cannot fetch later batches', async t => {
  const previous = process.env.SDP_API_KEY;
  process.env.SDP_API_KEY = 'fixture';
  t.after(() => { if (previous === undefined) delete process.env.SDP_API_KEY; else process.env.SDP_API_KEY = previous; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.notEqual(options.method, 'POST');
    return new URL(url).pathname === '/v1/wallets'
      ? Response.json({ data: { wallets: [{ id: 'cwlt_demo', publicKey: payer, walletId: 'privy_eb6tq0s42a31i2xh07lqczqy' }] } })
      : Response.json({ data: [], meta: { hasMore: false } });
  });
  const res = response();
  await feed({ method: 'GET', headers:sellerHeaders(t), query: { tripId: 'TRK-072', batch: '5' } }, res);
  assert.equal(res.code, 402);
  assert.equal(res.data.payload, undefined);
});


test('operator can publish an already signed envelope; edits and a wrong group fail before submission', () => {
  const env = signedBatch(trip, 3, key);
  assert.equal(verifyPublishedInput(env, trip, 3, env.publicKey), env);
  assert.throws(() => verifyPublishedInput(env, trip, 4, env.publicKey));
  assert.throws(() => verifyPublishedInput(env, trip, 3));
  const swapped = { ...env, signature: signedBatch(trip, 2, key).signature };
  assert.throws(() => verifyPublishedInput(swapped, trip, 3, env.publicKey));
});

test('discover one new memo, check the actual finalized transaction, and share work across concurrent readers', async t => {
  const digest = fingerprint(signedBatch(trip, 4, key));
  const memo = memoPrefix(trip.id, 4) + digest;
  const row = { err: null, signature, memo: '[87] ' + memo };
  assert.throws(() => publishedGroup([row, row], trip.id, 4), /Conflicting/);
  assert.equal(publishedGroup([row], trip.id, 5), undefined);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { method, params } = JSON.parse(options.body);
    calls.push(method);
    if (method === 'getSignaturesForAddress') {
      assert.deepEqual(params, [carrier, {commitment:'finalized', limit:100}]);
      return Response.json({ id: 1, result: [row] });
    }
    assert.equal(method, 'getTransaction');
    assert.equal(params[1].commitment, 'finalized');
    return Response.json({ id:1, result:{slot:189,blockTime:120,meta:{err:null},transaction:{signatures:[signature],message:{
      header:{numRequiredSignatures:1},accountKeys:[carrier,memoProgram],
      instructions:[{programIdIndex:1,accounts:[0],data:to58(Buffer.from(memo))}]}}} });
  });
  const results = await Promise.all([getBatchProof(trip.id,4,{}),getBatchProof(trip.id,4,{})]);
  assert.equal(results[0].digest,digest);
  assert.deepEqual(results[0],results[1]);
  assert.equal((await getBatchProof(trip.id,5,{})).status,'pending');
  assert.deepEqual(calls,['getSignaturesForAddress','getTransaction']);
});
