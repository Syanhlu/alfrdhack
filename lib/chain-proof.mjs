import { carrier, mint, payer, price, piCarrierWallet, piJourneyId, validSignature } from './payments.mjs';

function balance(records, owner) {
  if (!Array.isArray(records)) throw Error('Solana returned incomplete balance records.');
  return records.filter(row => row.owner === owner && row.mint === mint).reduce((sum, row) => {
    const units = row.uiTokenAmount;
    if (units?.decimals !== 6 || !/^\d+$/.test(units.amount)) throw Error('Unexpected USDC balance.');
    return sum + BigInt(units.amount);
  }, 0n);
}

export async function chainProof(signature, tripId) {
  if (tripId !== undefined && tripId !== piJourneyId) throw Error('Unknown payment proof target.');
  const recipient = tripId === piJourneyId ? piCarrierWallet() : carrier;
  if (!validSignature(signature)) throw Error('Invalid transaction signature.');
  const response = await fetch('https://api.devnet.solana.com', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'getTransaction',
      params: [signature, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }],
    }),
  });
  if (!response.ok) throw Error('Solana devnet is unavailable.');
  const body = await response.json();
  if (body.error || body.id !== 1) throw Error('Solana devnet could not check the transaction.');
  const tx = body.result;
  if (tx === null) return { status: 'pending' };
  if (tx?.transaction?.signatures?.[0] !== signature || tx.meta?.err !== null || !Number.isSafeInteger(tx.slot)) {
    throw Error('Solana did not return a successful matching transaction.');
  }
  const { preTokenBalances, postTokenBalances, fee } = tx.meta;
  const change = owner => balance(postTokenBalances, owner) - balance(preTokenBalances, owner);
  if (change(payer) !== -10000n || change(recipient) !== 10000n) {
    throw Error('The on-chain USDC movement does not match the fixed trip price and wallets.');
  }
  return { status: 'finalized', slot: tx.slot, blockTime: tx.blockTime,
    feeLamports: fee, buyerDebit: price, carrierCredit: price };
}
