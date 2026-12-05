import { createPublicKey, verify } from 'node:crypto';
import { fleetRoutes } from '../public/fleet-routes.mjs';

const allowedTrips = new Set(fleetRoutes.map(route => route.id));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const validWalletAddress = value => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const steps = ['received', 'sensors-read', 'response-ready'];
export const maxRequestAgeMs = 90_000;
const skewMs = 30_000;
export function truckRequest(tripIds) {
  if (!Array.isArray(tripIds) || !tripIds.length || new Set(tripIds).size !== tripIds.length ||
      !tripIds.every(id => allowedTrips.has(id))) throw Error('Invalid truck list.');
  return JSON.stringify(tripIds.map(id => Number(id.slice(4))));
}
export function parseTruckRequest(memo) {
  if (typeof memo !== 'string' || memo.length > 256) throw Error('Invalid truck request.');
  const ids = JSON.parse(memo).map(n => 'TRK-' + String(n).padStart(3,'0'));
  if (truckRequest(ids) !== memo) throw Error('Noncanonical truck request.');
  return ids;
}
export function sensorMessageFor(request,tripId) {
  if (request.message?.startsWith('[')) return truckRequest([tripId]);
  if (!request.positions) return 'Read trailer temperature and door state';
  // In-flight traces from the prior gateway must keep their exact signed instruction.
  return request.message?.includes('simulated GPS position') ? 'Read trailer temperature, door state and simulated GPS position'
    : 'Read trailer temperature, door state and GPS position';
}
export const sensorIdFor = tripId => 'probe-' + tripId.slice(4);
const validDuration = value => Number.isInteger(value) && value >= 0 && value <= maxRequestAgeMs;

function timestamp(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

export function validRequest(request, now = Date.now()) {
  if (!request || typeof request !== 'object') return false;
  const fields = Object.keys(request).sort().join(',');
  if (fields !== 'requestId,requestedAt,tripIds,view' && fields !== 'message,requestId,requestedAt,tripIds,view'
      && !(fields === 'message,positions,requestId,requestedAt,tripIds,view' && request.positions === true)) return false;
  if ('message' in request && (typeof request.message !== 'string' || !request.message.trim() ||
      request.message.length > 256 || /[\u0000-\u001f\u007f]/.test(request.message))) return false;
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
    || payload.view !== request.view || payload.positions !== request.positions || !validWalletAddress(payload.settlementWallet)
    || payload.requestId !== request.requestId || payload.requestedAt !== request.requestedAt || payload.message !== request.message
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
      && Number.isFinite(s.temp) && s.temp >= -50 && s.temp <= 80 && ['open', 'closed'].includes(s.door)
      && (!request.positions || validPosition(s.position));
  })) throw Error('Invalid Pi readings');
  if (request.message !== undefined) {
    const calls = payload.sensorCalls;
    if (!events.every(e => validDuration(e.durationMs)) || !Array.isArray(calls) || calls.length !== readings.length
      || !calls.every((c, i) => {
        const startMs = timestamp(c?.startedAt), finishMs = timestamp(c?.finishedAt);
        const sampleMs = timestamp(readings[i].at);
        return c?.tripId === request.tripIds[i] && c.sensorId === sensorIdFor(c.tripId) && c.message === sensorMessageFor(request,c.tripId)
          && startMs >= timestamp(events[0].at) && finishMs >= startMs && finishMs <= timestamp(events[1].at)
          && sampleMs >= startMs && sampleMs <= finishMs && validDuration(c.durationMs) && c.durationMs <= events[1].durationMs + 1;
      })) {
      throw Error('Invalid signed sensor timing');
    }
  }
  if (request.view === 'journey') {
    const current = readings[0];
    if (payload.historyMode !== 'simulated-reconstruction' || !Array.isArray(payload.history) || payload.history.length !== 5
      || !payload.history.every((s, i) => s?.tripId === current.tripId && Number.isFinite(s.temp)
        && s.temp >= -50 && s.temp <= 80 && ['open','closed'].includes(s.door)
        && (!request.positions || validPosition(s.position)) && timestamp(s.at) === timestamp(current.at) - (4-i) * 10000)
      || payload.history[4].temp !== current.temp || payload.history[4].door !== current.door) throw Error('Invalid journey history');
  } else if ('history' in payload || 'historyMode' in payload) throw Error('Unexpected paid journey data');
  return payload;
}

function validPosition(point) {
  return point && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 && Number.isFinite(point.lon) && Math.abs(point.lon) <= 180;
}
