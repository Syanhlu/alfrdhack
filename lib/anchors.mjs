import { carrier, validSignature } from './payments.mjs';

import { from58, memoProgram, rpc } from '../carrier/solana-rpc.mjs';
export { from58, memoProgram, rpc, to58 } from '../carrier/solana-rpc.mjs';

export const memoPrefix = (tripId, batch) => 'coldrelay:v1:' + tripId + ':' + batch + ':';

// RPC memo summaries identify candidates only. readAnchor independently validates the signed transaction.
export function publishedGroup(history, tripId, batch) {
  if (!Array.isArray(history)) throw Error('Incomplete carrier history');
  const prefix = memoPrefix(tripId, batch);
  let found;
  for (const row of history) {
    if (row.err || typeof row.memo !== 'string') continue;
    const memo = row.memo.replace(/^\[\d+\] /, '');
    if (!memo.startsWith(prefix)) continue;
    const digest = memo.slice(prefix.length);
    if (found || !validSignature(row.signature) || !/^[a-f0-9]{64}$/.test(digest)) throw Error('Conflicting carrier memos for this batch');
    found = { signature: row.signature, digest };
  }
  return found;
}

export function inspectAnchor(tx, signature, tripId, batch) {
  const result = { tripId, batch, signature, explorerUrl: 'https://explorer.solana.com/tx/' + signature + '?cluster=devnet' };
  if (tx === null) return { ...result, status: 'pending' };
  const message = tx?.transaction?.message;
  const ix = message?.instructions?.[0];
  if (!validSignature(signature) || tx?.transaction?.signatures?.[0] !== signature || tx.meta?.err !== null
      || !Number.isSafeInteger(tx.slot) || message?.header?.numRequiredSignatures !== 1 || message.accountKeys?.[0] !== carrier
      || message.instructions.length !== 1 || !ix || message.accountKeys[ix.programIdIndex] !== memoProgram
      || ix.accounts?.length !== 1 || ix.accounts[0] !== 0) throw Error('Invalid carrier memo transaction');
  const memo = from58(ix.data).toString('utf8');
  const prefix = memoPrefix(tripId, batch);
  if (!memo.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(memo.slice(prefix.length))) throw Error('Receipt belongs to another batch');
  return { ...result, status: 'finalized', digest: memo.slice(prefix.length), slot: tx.slot, blockTime: tx.blockTime };
}

export async function readAnchor(signature, tripId, batch, request = rpc) {
  if (!validSignature(signature)) throw Error('Invalid anchor signature');
  const tx = await request('getTransaction', [signature, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 }]);
  return inspectAnchor(tx, signature, tripId, batch);
}
