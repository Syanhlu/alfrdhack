import { requireSeller } from '../lib/seller-session.mjs';
import { batchCount, monitoredTrips, signedBatch } from '../lib/batches.mjs';
import { getReceipt } from '../lib/payments.mjs';
import { signedReport, trips } from '../lib/telemetry.mjs';

export default async function feed(req, res) {
  if (!requireSeller(req,res)) return;
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to request a signed trip report.' });
  }
  const trip = trips.find(({ id }) => id === req.query.tripId);
  if (!trip) return res.status(404).json({ message: 'Unknown demo trip.' });

  const batch = req.query.batch;
  if (batch !== undefined && (!monitoredTrips.includes(trip.id) || typeof batch !== 'string'
      || !/^[1-9]$/.test(batch) || Number(batch) > batchCount)) {
    return res.status(400).json({ message: 'Unknown journey batch.' });
  }

  let receipt;
  try {
    receipt = await getReceipt(trip.id);
  } catch {
    return res.status(503).json({ message: 'Unable to check the trip receipt. Try again shortly.' });
  }
  if (receipt?.status !== 'confirmed' && receipt?.status !== 'included') {
    const pending = receipt?.status === 'pending';
    return res.status(pending ? 409 : 402).json({
      status: receipt?.status ?? 'locked',
      message: pending ? 'The trip payment is awaiting confirmation.' : 'This trip requires a confirmed payment.',
    });
  }
  try {
    return res.status(200).json(batch === undefined ? signedReport(trip) : signedBatch(trip, Number(batch)));
  } catch {
    return res.status(503).json({ message: 'The carrier feed signing key is unavailable.' });
  }
}
