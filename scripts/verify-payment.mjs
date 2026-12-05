import assert from 'node:assert/strict';
import { chainProof } from '../lib/chain-proof.mjs';

const proof = await chainProof(process.argv[2], process.argv[3]);
assert.equal(proof.status, 'finalized', 'Devnet has no finalized receipt available yet.');
console.log('Finalized on Solana devnet at slot ' + proof.slot + '. Buyer paid ' + proof.buyerDebit + ' test USDC to the demo carrier.');
