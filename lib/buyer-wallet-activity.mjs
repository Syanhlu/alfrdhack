import { parseTruckRequest, validWalletAddress } from '../carrier/protocol.mjs';
import { validSignature } from './payments.mjs';
import { fetchFleetMemos } from './pi-origin.mjs';

function safeTime(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw Error('Invalid receipt time.');
  return new Date(ms).toISOString();
}

export function walletActivity(state) {
  if (state?.network !== 'devnet' || !validWalletAddress(state.wallets?.agent) ||
      !validWalletAddress(state.wallets?.carrier) || state.wallets.agent === state.wallets.carrier) throw Error('Invalid wallets.');
  const {agent,carrier} = state.wallets;
  const ex = state.exchange;
  const result = {network:'devnet',wallets:{agent,carrier},exchange:null};
  // Earlier public replies encoded sensor samples. Only project the current fingerprint protocol.
  if (!ex || !['commitment-v1','commitment-v2'].includes(ex.privacy)) return result;
  const structured = ex.privacy === 'commitment-v2';
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ex.id) ||
      !['publishing','confirmed','failed'].includes(ex.status)) throw Error('Invalid exchange.');
  const legs = ['request','reply'].map(kind => {
    const parts = ex[kind]?.parts;
    if (!Array.isArray(parts) || parts.length > 1) throw Error('Invalid receipt count.');
    if (!parts.length) return {kind,status:'waiting'};
    const {status,signature,feeLamports,memo,updatedAt} = parts[0];
    if (!['queued','submitted','confirmed'].includes(status)) throw Error('Invalid receipt state.');
    const receipt = {kind,status};
    if (structured) {
      if (kind === 'request') parseTruckRequest(memo);
      else {
        const reply = JSON.parse(memo);
        if (!validSignature(reply?.request) || reply.request !== ex.request.parts[0]?.signature ||
            !/^[A-Za-z0-9_-]{43}$/.test(reply.proof) || JSON.stringify({request:reply.request,proof:reply.proof}) !== memo) throw Error('Invalid carrier receipt.');
        receipt.fingerprint = reply.proof;
      }
      receipt.memo = memo;
    }
    if (updatedAt) receipt.at = safeTime(updatedAt);
    if (status === 'queued') return receipt;
    if (!validSignature(signature)) throw Error('Invalid receipt signature.');
    receipt.signature = signature;
    if (status === 'confirmed') {
      if (!Number.isSafeInteger(feeLamports) || feeLamports < 0 || !updatedAt) throw Error('Invalid transaction fee or time.');
      receipt.feeLamports = feeLamports;
      const amount = parts[0].transferLamports ?? (structured ? undefined : 0);
      if (amount !== (structured ? 1 : 0)) throw Error('Invalid wallet transfer amount.');
      receipt.transferLamports = amount;
      if (kind === 'reply' && !structured) {
        if (typeof memo !== 'string' || !/^c203[0-9a-f]{96}$/.test(memo) ||
            memo.slice(4,36) !== ex.id.replaceAll('-','')) throw Error('Invalid carrier commitment.');
        receipt.fingerprint = memo.slice(36);
      }
    }
    return receipt;
  });
  if (ex.status === 'confirmed' && legs.some(leg=>leg.status !== 'confirmed')) throw Error('Missing receipt.');
  result.exchange = {id:ex.id,status:ex.status,startedAt:safeTime(ex.createdAt),updatedAt:safeTime(ex.updatedAt),legs};
  return result;
}

export async function buyerWalletActivity(req,res) {
  try {
    const upstream = await fetchFleetMemos();
    return res.status(200).json(walletActivity(await upstream.json()));
  } catch {
    return res.status(503).json({message:'The carrier’s wallet receipts are unavailable.'});
  }
}
