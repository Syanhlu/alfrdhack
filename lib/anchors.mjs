import { carrier, validSignature } from './payments.mjs';

export const memoProgram = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function from58(value) {
  if (typeof value !== 'string' || !value || value.length > 256) throw Error('Invalid base58');
  let n = 0n;
  for (const c of value) {
    const i = alphabet.indexOf(c);
    if (i < 0) throw Error('Invalid base58');
    n = n * 58n + BigInt(i);
  }
  const hex = n.toString(16);
  return Buffer.concat([Buffer.alloc(value.match(/^1*/)[0].length), n ? Buffer.from((hex.length % 2 ? '0' : '') + hex, 'hex') : Buffer.alloc(0)]);
}

export function to58(bytes) {
  let n = BigInt('0x' + bytes.toString('hex')), value = '';
  for (; n; n /= 58n) value = alphabet[Number(n % 58n)] + value;
  for (const b of bytes) { if (b) break; value = '1' + value; }
  return value;
}

export async function rpc(method, params) {
  const response = await fetch('https://api.devnet.solana.com', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
    signal: AbortSignal.timeout(12000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok) {
    const error = Error('Devnet RPC ' + method + ' returned HTTP ' + response.status);
    error.status = response.status;
    const retry = response.headers.get('retry-after');
    if (retry) error.retryAfterMs = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
    throw error;
  }
  const data = await response.json();
  if (data.error || data.id !== 1 || !Object.hasOwn(data, 'result')) throw Error('Devnet RPC rejected ' + method + ' (' + (data.error?.code ?? 'invalid response') + ')');
  return data.result;
}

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
