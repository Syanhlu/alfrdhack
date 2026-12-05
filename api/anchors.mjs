import manifest from '../lib/anchor-manifest.json' with { type: 'json' };
import { batchCount, monitoredTrips } from '../lib/batches.mjs';
import { publishedGroup, readAnchor, rpc } from '../lib/anchors.mjs';
import { carrier } from '../lib/payments.mjs';

const recentlyRead = new Map();
async function finalizedReceipt(signature, tripId, batch) {
  const id = tripId + ':' + batch + ':' + signature;
  const previous = recentlyRead.get(id);
  if (previous && Date.now() < previous.expires) return previous.promise;
  const entry = { expires: Date.now() + 300000, promise: readAnchor(signature, tripId, batch) };
  recentlyRead.set(id, entry);
  try {
    const proof = await entry.promise;
    if (proof.status !== 'finalized') recentlyRead.delete(id);
    return proof;
  } catch (e) {
    recentlyRead.delete(id);
    throw e;
  }
}

// Share one short-lived scan across new batches; old replay receipts have explicit signature pointers.
let carrierHistory;
async function discover(tripId, batch) {
  if (!carrierHistory || Date.now() >= carrierHistory.expires) {
    carrierHistory = {
      expires: Date.now() + 12000,
      promise: rpc('getSignaturesForAddress', [carrier, { commitment: 'finalized', limit: 100 }]),
    };
  }
  let history;
  try { history = await carrierHistory.promise; }
  catch (e) { carrierHistory = undefined; throw e; }
  return publishedGroup(history, tripId, batch)?.signature;
}

export async function getBatchProof(tripId, batch, archive = manifest) {
  const signature = archive[tripId]?.[batch] || await discover(tripId, batch);
  if (!signature) return { tripId, batch, status: 'pending' };
  return finalizedReceipt(signature, tripId, batch);
}

export default async function anchors(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to verify a batch receipt.' });
  }
  const { tripId, batch: number } = req.query || {};
  if (!monitoredTrips.includes(tripId) || typeof number !== 'string' || !/^[1-9]$/.test(number) || Number(number) > batchCount) {
    return res.status(400).json({ message: 'Unknown shipment or batch.' });
  }
  const batch = Number(number);
  try {
    const proof = await getBatchProof(tripId, batch);
    if (proof.status === 'finalized') res.setHeader('Vercel-CDN-Cache-Control', 'public, max-age=300');
    return res.status(proof.status === 'finalized' ? 200 : 202).json(proof);
  } catch (e) {
    if (e.status === 429) res.setHeader('Retry-After', String(Math.ceil((e.retryAfterMs || 3000) / 1000)));
    return res.status(503).json({ tripId, batch, status: 'unavailable', message: 'The batch receipt could not be verified on Solana devnet.' });
  }
}
