import { readVerifiedFleetHistory } from '../lib/verified-fleet-history.mjs';
import { requireSeller } from '../lib/seller-session.mjs';

export default async function fleetHistory(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireSeller(req, res)) return;
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to open the fleet report.' });
  }
  if (Object.keys(req.query || {}).length) return res.status(400).json({ message: 'Unexpected report parameters.' });
  try {
    const history = await readVerifiedFleetHistory();
    return res.status(200).json({ ...history, verified: true, restrictedTrips: [] });
  } catch {
    return res.status(503).json({ message: 'The Pi history could not be verified. Try the report again.' });
  }
}
