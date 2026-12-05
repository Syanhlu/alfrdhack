import assert from 'node:assert/strict';
import { carrier, mint, payer } from '../lib/payments.mjs';

const signature = process.argv[2];
assert.match(signature ?? '', /^[1-9A-HJ-NP-Za-km-z]{64,88}$/, 'Pass a devnet transaction signature.');
const response = await fetch('https://api.devnet.solana.com', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'getTransaction',
    params: [signature, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }],
  }),
  signal: AbortSignal.timeout(20000),
});
assert.ok(response.ok, 'Devnet RPC returned HTTP ' + response.status);
const { result } = await response.json();
assert.ok(result?.meta, 'Devnet has no finalized transaction available for this signature.');
assert.equal(result.transaction.signatures[0], signature);
assert.equal(result.meta.err, null, 'The transaction failed on-chain.');
const { preTokenBalances, postTokenBalances } = result.meta;
function balance(records, owner) {
  return records.filter(account => account.mint === mint && account.owner === owner)
    .reduce((sum, account) => {
      assert.equal(account.uiTokenAmount.decimals, 6);
      return sum + BigInt(account.uiTokenAmount.amount);
    }, 0n);
}
assert.equal(balance(postTokenBalances, payer) - balance(preTokenBalances, payer), -10000n);
assert.equal(balance(postTokenBalances, carrier) - balance(preTokenBalances, carrier), 10000n);
console.log('Finalized on Solana devnet at slot ' + result.slot + '. Buyer paid 0.01 test USDC to the demo carrier.');
