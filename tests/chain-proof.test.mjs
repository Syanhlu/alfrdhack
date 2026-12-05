import assert from 'node:assert/strict';
import test from 'node:test';
import { chainProof } from '../lib/chain-proof.mjs';
import { carrier, mint, payer } from '../lib/payments.mjs';

const signature = '2'.repeat(88);
const balance = (owner, amount) => ({ owner, mint, uiTokenAmount: { decimals: 6, amount } });

test('independent proof checks finality, signature, mint and both token deltas', async t => {
  const result = { transaction: { signatures: [signature] }, slot: 512, blockTime: 123456, meta: {
    err: null, fee: 5000,
    preTokenBalances: [balance(payer, '40000')],
    postTokenBalances: [balance(payer, '30000'), balance(carrier, '10000')],
  }};
  let rpcResult = result;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.devnet.solana.com');
    const rpc = JSON.parse(options.body);
    assert.equal(rpc.method, 'getTransaction');
    assert.equal(rpc.params[1].commitment, 'finalized');
    return Response.json({ jsonrpc: '2.0', id: 1, result: rpcResult });
  });
  await assert.rejects(chainProof('bogus'), /Invalid transaction/);
  assert.deepEqual(await chainProof(signature), {
    status: 'finalized', slot: 512, feeLamports: 5000, blockTime: 123456, buyerDebit: '0.01', carrierCredit: '0.01',
  });
  for (const modify of [
    tx => { tx.meta.postTokenBalances[1].mint = 'wrong mint'; },
    tx => { tx.meta.postTokenBalances[0].uiTokenAmount.amount = '20000'; },
    tx => { tx.meta.postTokenBalances[1].owner = payer; },
    tx => { tx.meta.err = 'failed'; },
    tx => { tx.transaction.signatures[0] = 'different transaction'; },
  ]) {
    rpcResult = structuredClone(result);
    modify(rpcResult);
    await assert.rejects(chainProof(signature));
  }
  rpcResult = null;
  assert.deepEqual(await chainProof(signature), { status: 'pending' });
});
