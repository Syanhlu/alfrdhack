import { createHash, createPublicKey, verify } from 'node:crypto';
import { carrierPublicKey } from '../public/carrier-key.js';
import { signPayload } from './telemetry.mjs';

export const monitoredTrips = ['TRK-071', 'TRK-072'];
export const batchCount = 5;

const continuations = {
  'TRK-071': [[4, 7.1], [9, 6.4], [10, 6.3]],
  'TRK-072': [[4, 8], [9, 8.1], [14, 8.2], [15, 8.2]],
};
function batchPayload(trip, batch) {
  if (!monitoredTrips.includes(trip.id) || !Number.isInteger(batch) || batch < 1 || batch > batchCount) throw Error('Unknown journey batch');
  let samples;
  if (batch <= 3) samples = trip.samples.slice((batch - 1) * 4, batch * 4);
  else {
    const rows = continuations[trip.id];
    samples = rows.slice(batch === 4 ? 0 : 2, batch === 4 ? 2 : undefined).map(([minute, temp]) => {
      const at = '2026-12-05T12:' + String(minute).padStart(2, '0') + ':00.000Z';
      return { at, temp, door: at === trip.eta ? 'open' : 'closed' };
    });
  }
  return { v: 1, tripId: trip.id, batch, samples };
}

export function signedBatch(trip, batch, signingKey) {
  const payload = batchPayload(trip, batch);
  return { payload, ...signPayload(payload, signingKey) };
}

export function fingerprint({ payload, signature }) {
  return createHash('sha256').update(JSON.stringify({ payload, signature })).digest('hex');
}

export function verifyPublishedInput(envelope, trip, batch, expectedKey = carrierPublicKey) {
  const bytes = JSON.stringify(envelope?.payload);
  if (envelope?.publicKey !== expectedKey || typeof envelope.signature !== 'string'
      || bytes !== JSON.stringify(batchPayload(trip, batch))) throw Error('Envelope does not match the configured carrier or journey group');
  const key = createPublicKey({ key: Buffer.from(expectedKey, 'base64'), format: 'der', type: 'spki' });
  if (!verify(null, Buffer.from(bytes), key, Buffer.from(envelope.signature, 'base64'))) throw Error('Invalid carrier batch signature');
  return envelope;
}
