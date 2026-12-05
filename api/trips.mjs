import { requireSeller } from '../lib/seller-session.mjs';
import { asOf, trips } from '../lib/telemetry.mjs';

export default function listTrips(req, res) {
  if (!requireSeller(req,res)) return;
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to view the shipment list.' });
  }
  const previews = trips.map(trip => {
    if (trip.accessMode) {
      const { at, temp } = trip.samples.at(-1);
      return { ...trip, samples: [{ at, temp }] };
    }
    return { ...trip, samples: trip.samples.filter((_, i) => i % 4 === 0 || i === trip.samples.length - 1) };
  });
  return res.status(200).json({ asOf, simulated: true, trips: previews });
}
