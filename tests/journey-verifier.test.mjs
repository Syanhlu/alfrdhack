import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { fingerprint as browserFingerprint, matchesSnapshot } from '../public/journey-verifier.js';
import { signedBatch, fingerprint, verifyPublishedInput } from '../lib/batches.mjs';
import { trips } from '../lib/telemetry.mjs';
import demo from '../public/hash-demo-batch.json' with { type: 'json' };
import manifest from '../lib/anchor-manifest.json' with { type: 'json' };
import { carrierPublicKey } from '../public/carrier-key.js';

test('the seller demo opens the carrier’s signed batch and detects and reverses a one-reading edit', async () => {
  const { tripId, batch } = demo.payload;
  assert.equal(demo.receipt.signature, manifest[tripId][batch]);
  verifyPublishedInput({ ...demo, publicKey: carrierPublicKey }, trips.find(trip => trip.id === tripId), batch);
  const copy = structuredClone(demo);
  const last = copy.payload.samples.at(-1);
  assert.equal(await browserFingerprint(copy), demo.receipt.digest);
  last.temp = 3;
  assert.notEqual(await browserFingerprint(copy), demo.receipt.digest);
  last.temp = demo.payload.samples.at(-1).temp;
  assert.equal(await browserFingerprint(copy), demo.receipt.digest);
});

test('browser and carrier fingerprint the same bytes and detect a different signed history', async () => {
  const key = generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64');
  const trip = trips.find(t => t.id === 'TRK-072');
  const batches = [1,2,3].map(n => signedBatch(trip,n,key));
  const samples = batches.flatMap(g => g.payload.samples);
  assert.ok(matchesSnapshot(trip.samples,samples));
  assert.equal(await browserFingerprint(batches[2]),fingerprint(batches[2]));
  const changed = structuredClone(trip);
  changed.samples.at(-1).temp += 1;
  const alternate = signedBatch(changed,3,key);
  assert.notEqual(await browserFingerprint(alternate),fingerprint(batches[2]));
  assert.equal(matchesSnapshot(changed.samples,samples),false);
  assert.equal(matchesSnapshot(trip.samples,samples.slice(1)),false);
});
