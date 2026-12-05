import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, webcrypto } from 'node:crypto';
import test from 'node:test';
import { asOf, readingStatus, signedReport, trips } from '../lib/telemetry.mjs';

test('existing report payloads remain stable and the two receiving trips share a warm preview', () => {
  assert.deepEqual(trips.map(({ id, status }) => [id, status]), [
    ['TRK-042', 'warm'], ['TRK-018', 'normal'], ['TRK-067', 'stale'], ['TRK-071', 'warm'], ['TRK-072', 'warm'],
  ]);
  const earlier = trips.filter(t => ['TRK-042', 'TRK-018', 'TRK-067'].includes(t.id));
  assert.equal(createHash('sha256').update(JSON.stringify(earlier)).digest('hex'), '0f91a9ca33bfa41460926059295d7107c74249411a6728d10953de5a3786815d');
  for (const trip of trips) {
    assert.equal(trip.sampledAt, trip.samples.at(-1).at);
    assert.equal(trip.status, readingStatus(trip.samples.at(-1), trip.range));
  }
});

test('shipment limits are inclusive and freshness wins over a historical temperature alert', () => {
  assert.equal(readingStatus({ at: asOf, temp: 2 }, [2, 6]), 'normal');
  assert.equal(readingStatus({ at: asOf, temp: 6 }, [2, 6]), 'normal');
  assert.equal(readingStatus({ at: asOf, temp: 1.9 }, [2, 6]), 'cold');
  assert.equal(readingStatus({ at: '2026-12-05T11:45:00Z', temp: 7 }, [2, 6]), 'warm');
  assert.equal(readingStatus({ at: '2026-12-05T11:44:59Z', temp: 7 }, [2, 6]), 'stale');
});

test('a browser can verify signed bytes and detect edits to identity, times, or temperature', async () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const key = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const { signature, publicKey, ...report } = signedReport(trips[0], key);
  const verifier = await webcrypto.subtle.importKey('spki', Buffer.from(publicKey, 'base64'), 'Ed25519', false, ['verify']);
  const verify = (payload) => webcrypto.subtle.verify('Ed25519', verifier, Buffer.from(signature, 'base64'), new TextEncoder().encode(JSON.stringify(payload)));
  assert.equal(await verify(report), true);
  for (const edit of [
    { ...report, asOf: '2030-01-01T00:00:00Z' },
    { ...report, simulated: false },
    { ...report, trip: { ...report.trip, id: 'TRK-067' } },
    { ...report, trip: { ...report.trip, sampledAt: asOf } },
    { ...report, trip: { ...report.trip, samples: [{ at: asOf, temp: 42 }] } },
  ]) assert.equal(await verify(edit), false);
  assert.equal(signedReport(trips[0], key).signature, signature);
});

test('reports fail closed without the carrier signing key', () => {
  assert.throws(() => signedReport(trips[0], ''), /TRIP_SIGNING_KEY/);
  assert.throws(() => signedReport(trips[0], 'invalid'));
});
