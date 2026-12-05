import { createPublicKey, verify } from 'node:crypto';

const allowedTrips = new Set(['TRK-071', 'TRK-072']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const validWalletAddress = value => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const steps = ['received', 'sensors-read', 'response-ready'];
export const maxRequestAgeMs = 90_000;
const skewMs = 30_000;

function timestamp(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

export function validRequest(request, now = Date.now()) {
  if (!request || Object.keys(request).sort().join(',') !== 'requestId,requestedAt,tripIds,view') return false;
  const { requestId, requestedAt, tripIds, view } = request;
  const age = now - timestamp(requestedAt);
  return typeof requestId === 'string' && uuid.test(requestId) && age >= -skewMs && age <= maxRequestAgeMs
    && Array.isArray(tripIds) && tripIds.length > 0 && tripIds.length <= allowedTrips.size
    && new Set(tripIds).size === tripIds.length && tripIds.every(id => allowedTrips.has(id))
    && (view === 'fleet' || (view === 'journey' && tripIds.length === 1 && tripIds[0] === 'TRK-072'));
}

// Verify the original request and configured Pi identity before logging any returned reading.
export function verifyCarrierResponse(envelope, request, pinnedPublicKey, now = Date.now()) {
  const { payload, signature, publicKey } = envelope || {};
  if (!validRequest(request, now) || !payload || publicKey !== pinnedPublicKey || !pinnedPublicKey
    || payload.v !== 1 || payload.source !== 'strawberry-pi' || payload.simulated !== true
    || payload.view !== request.view || !validWalletAddress(payload.settlementWallet)
    || payload.requestId !== request.requestId || payload.requestedAt !== request.requestedAt
    || JSON.stringify(payload.tripIds) !== JSON.stringify(request.tripIds)
    || typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) throw Error('Mismatched Pi response');

  const key = createPublicKey({ key: Buffer.from(pinnedPublicKey, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(JSON.stringify(payload)), key, Buffer.from(signature, 'base64'))) {
    throw Error('Invalid Pi signature');
  }
  const events = payload.events;
  const start = timestamp(request.requestedAt) - skewMs;
  if (!Array.isArray(events) || events.length !== steps.length || !events.every((event, i) => {
    const before = i ? timestamp(events[i - 1].at) : start;
    const ms = timestamp(event?.at);
    return event?.step === steps[i] && ms >= before && ms <= now + skewMs;
  })) throw Error('Invalid Pi event history');
  const readings = payload.readings;
  if (!Array.isArray(readings) || readings.length !== request.tripIds.length || !readings.every((s, i) => {
    const at = timestamp(s?.at);
    return s?.tripId === request.tripIds[i] && at >= timestamp(events[0].at) && at <= timestamp(events[1].at)
      && Number.isFinite(s.temp) && s.temp >= -50 && s.temp <= 80 && ['open', 'closed'].includes(s.door);
  })) throw Error('Invalid Pi readings');
  if (request.view === 'journey') {
    const current = readings[0];
    if (payload.historyMode !== 'simulated-reconstruction' || !Array.isArray(payload.history) || payload.history.length !== 5
      || !payload.history.every((s, i) => s?.tripId === current.tripId && Number.isFinite(s.temp)
        && s.temp >= -50 && s.temp <= 80 && ['open','closed'].includes(s.door)
        && timestamp(s.at) === timestamp(current.at) - (4-i) * 10000)
      || payload.history[4].temp !== current.temp || payload.history[4].door !== current.door) throw Error('Invalid journey history');
  } else if ('history' in payload || 'historyMode' in payload) throw Error('Unexpected paid journey data');
  return payload;
}
