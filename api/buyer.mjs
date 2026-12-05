import { chainProof } from '../lib/chain-proof.mjs';
import { getReceipt, piJourneyId } from '../lib/payments.mjs';
import { trips } from '../lib/telemetry.mjs';
import { readVerifiedFleetHistory } from '../lib/verified-fleet-history.mjs';
import { makeReport } from '../public/fleet-reports.js';

// The shared demo buyer has two inbound bookings at New Covent Garden Market.
const bookings = ['TRK-071', 'TRK-072'].map(id => trips.find(trip => trip.id === id));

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
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to view your deliveries.' });
  }
  if (Object.keys(req.query || {}).length) return res.status(400).json({ message: 'Unexpected delivery parameters.' });
  try {
    const [history, pass] = await Promise.all([readVerifiedFleetHistory(), paidPassStatus()]);
    const observedHistory = { ...history, verified: true, from: history.reconstructedBefore || history.from };
    return res.status(200).json({
      asOf: history.to, source: history.source,
      journeys: bookings.map(trip => journeySummary(trip, observedHistory, pass)),
    });
  } catch {
    return res.status(503).json({ message: 'The carrier update could not be verified. Check again shortly.' });
  }
}
