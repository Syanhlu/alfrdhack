import { getReceipt } from '../lib/payments.mjs';
import { signedReport, trips } from '../lib/telemetry.mjs';

export default async function feed(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to request a signed trip report.' });
  }
  const trip = trips.find(({ id }) => id === req.query.tripId);
  if (!trip) return res.status(404).json({ message: 'Unknown demo trip.' });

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
    return res.status(200).json(signedReport(trip));
  } catch {
    return res.status(503).json({ message: 'The carrier feed signing key is unavailable.' });
  }
}
