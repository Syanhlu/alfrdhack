import { chainProof } from '../lib/chain-proof.mjs';
import { validSignature } from '../lib/payments.mjs';

export default async function proof(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ message: 'Use GET to check a transaction.' });
  }
  if (!validSignature(req.query?.signature)) {
    return res.status(400).json({ message: 'A valid Solana transaction signature is required.' });
  }
  try {
    const evidence = await chainProof(req.query.signature);
    return res.status(evidence.status === 'pending' ? 202 : 200).json(evidence);
  } catch {
    return res.status(503).json({ message: 'The finalized transfer could not be independently verified on Solana devnet. Check the receipt again.' });
  }
}
