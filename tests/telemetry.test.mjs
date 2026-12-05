import assert from 'node:assert/strict';
import { generateKeyPairSync, webcrypto } from 'node:crypto';
import test from 'node:test';
import { asOf, readingStatus, signedReport, trips } from '../lib/telemetry.mjs';

test('the replay includes one warm, one normal, and one stale trip', () => {
  assert.deepEqual(trips.map(({ id, status }) => [id, status]), [
    ['TRK-042', 'warm'], ['TRK-018', 'normal'], ['TRK-067', 'stale'],
  ]);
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
