import { chainProof } from '../lib/chain-proof.mjs';
import { getReceipt, piJourneyId } from '../lib/payments.mjs';
import { trips } from '../lib/telemetry.mjs';
import { readVerifiedFleetHistory } from '../lib/verified-fleet-history.mjs';
import { buyerWalletActivity } from '../lib/buyer-wallet-activity.mjs';
import { makeReport } from '../public/fleet-reports.js';

// The shared demo buyer has two inbound bookings at New Covent Garden Market.
const bookedIds = ['TRK-071', 'TRK-072'];

async function paidPassStatus() {
  try {
    const receipt = await getReceipt(piJourneyId);
    if (receipt.status === 'locked') return 'restricted';
    if (receipt.status === 'confirmed' && (await chainProof(receipt.signature, piJourneyId)).status === 'finalized') {
      return 'active';
    }
  } catch { /* The included booking can still be reported. */ }
  return 'unknown';
}

function journeySummary(booking, history, pass) {
  const journey = { tripId: booking.id, from: booking.origin, to: booking.destination };
  const access = booking.accessMode === 'included' ? 'included' : pass === 'active' ? 'active' : 'available';
  if (access === 'available') {
    return { ...journey, access, status: pass, action: pass === 'restricted'
      ? 'Review the journey pass to open this delivery report.'
      : 'The journey pass is being checked. Check again before approving a payment.' };
  }

  const report = makeReport(history, { ids: [booking.id], windowMs: 600000 });
  const truck = report.rows[0];
  if (truck.level === 'red') return { ...journey, access, status: 'attention',
    action: 'Contact dispatch to check refrigeration en route. Prioritise this load for inspection on arrival.' };
  if (truck.level === 'amber') return { ...journey, access, status: 'watch',
    action: truck.longest >= 60000 ? 'Ask dispatch to review an earlier cold-chain issue before unloading.'
      : 'Watch the next update. Ask dispatch for a check if the alert persists.' };
  return { ...journey, access, status: 'clear', action: 'Keep the scheduled receiving slot. Routine inspection on arrival.' };
}

export default async function buyer(req, res) {
  const started = performance.now();
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Vary', 'Accept');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to view your deliveries.' });
  }
  const params = Object.keys(req.query || {});
  if (params.length === 1 && params[0] === 'activity' && req.query.activity === 'wallets') return buyerWalletActivity(req, res);
  if (params.length) return res.status(400).json({ message: 'Unexpected delivery parameters.' });
  const stream = (req.headers?.accept || '').split(',').some(type => type.trim().toLowerCase() === 'application/x-ndjson');
  if (stream) {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.flushHeaders?.();
  }
  let finished = false;
  function step(name, state, message, since) {
    const now = performance.now();
    if (stream && !finished && !res.destroyed && !res.writableEnded) {
      const frame = { type:'step', step:name, state, message, elapsedMs:Math.round(now-started) };
      if (since !== undefined) frame.durationMs = Math.round(now-since);
      res.write(JSON.stringify(frame)+'\n');
    }
    return now;
  }
  try {
    const requestStart = step('request', 'active', 'Looking up this buyer’s booked deliveries.');
    const bookings = bookedIds.map(id => trips.find(trip => trip.id === id));
    step('request', 'done', 'Two inbound journeys selected.', requestStart);
    const carrierStart = step('carrier', 'active', 'Requesting the signed carrier update from the Raspberry Pi.');
    const carrier = readVerifiedFleetHistory().then(history => {
      step('carrier', 'done', 'Carrier signature and update time verified.', carrierStart);
      return history;
    }, error => {
      step('carrier', 'warning', 'The carrier update could not be verified.', carrierStart);
      throw error;
    });
    const accessStart = step('access', 'active', 'Checking the journey pass for truck 72.');
    const access = paidPassStatus().then(pass => {
      if (pass === 'active') step('access', 'done', 'Existing journey payment verified on Solana devnet.', accessStart);
      else step('access', 'warning', pass === 'restricted' ? 'Truck 72 requires a journey pass.' : 'Journey payment could not be confirmed.', accessStart);
      return pass;
    });
    const [history, pass] = await Promise.all([carrier, access]);
    const reportStart = step('report', 'active', 'Preparing dispatch actions for your deliveries.');
    const observedHistory = { ...history, verified: true, from: history.reconstructedBefore || history.from };
    const result = {
      asOf: history.to, source: history.source,
      journeys: bookings.map(trip => journeySummary(trip, observedHistory, pass)),
    };
    step('report', 'done', 'Dispatch summary ready.', reportStart);
    if (!stream) return res.status(200).json(result);
    finished = true;
    if (!res.destroyed) res.end(JSON.stringify({ type:'complete', ...result, durationMs:Math.round(performance.now()-started) })+'\n');
  } catch {
    const message = 'The carrier update could not be verified. Check again shortly.';
    if (!stream) return res.status(503).json({ message });
    finished = true;
    if (!res.destroyed) res.end(JSON.stringify({ type:'error', message, elapsedMs:Math.round(performance.now()-started) })+'\n');
  }
}
