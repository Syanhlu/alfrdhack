// Public display of wallet memos. The carrier's off-chain sensor readings stay out of this response.
import { fetchFleetMemos } from '../lib/pi-origin.mjs';
import { validSignature } from '../lib/payments.mjs';

export function displayExchange(state) {
  if (state.network !== 'devnet') throw Error('Unexpected network');
  const ex = state.exchange;
  if (!ex) return null;
  const id = ex.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
      || !['publishing','confirmed','failed'].includes(ex.status)) throw Error('Invalid exchange');
  const request = ex.request.parts;
  const key = id.replaceAll('-','');
  if (!Array.isArray(request) || request.length > 255 || request.some(p =>
    typeof p.memo !== 'string' || !p.memo.startsWith('c101'+key) || !/^[0-9a-f]{74,400}$/.test(p.memo))) throw Error('Invalid request memo');
  const receipts = request.map(p => ({
    memo:p.memo, confirmed:p.status === 'confirmed', signature:p.status === 'confirmed' && validSignature(p.signature) ? p.signature : null,
  }));
  const part = ex.privacy === 'commitment-v1' && ex.reply.parts[0];
  const fingerprint = part?.status === 'confirmed' && /^c203[0-9a-f]{96}$/.test(part.memo) && part.memo.slice(4,36) === key
    ? {hex:part.memo.slice(36),verified:ex.fingerprintVerified === true,signature:validSignature(part.signature) ? part.signature : null} : null;
  return {id,status:ex.status,request:receipts,fingerprint};
}

export default async function memoDisplay(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'GET') {res.setHeader('Allow','GET'); return res.status(405).end();}
  try {
    const upstream = await fetchFleetMemos();
    return res.status(200).json({exchange:displayExchange(await upstream.json())});
  } catch {return res.status(503).json({message:'Wallet messages are temporarily unavailable.'});}
}
