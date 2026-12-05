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
