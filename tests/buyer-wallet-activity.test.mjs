import {test} from 'node:test';
import assert from 'node:assert/strict';
import {walletActivity} from '../lib/buyer-wallet-activity.mjs';
import {to58} from '../carrier/solana-rpc.mjs';

test('buyer wallet activity exposes receipts and a fingerprint, omitting readings and older encoded replies',()=>{
  const id='3437b7eb-4821-4784-b296-987cbf3995b6';
  const at='2026-12-05T13:30:09.000Z', digest='ab'.repeat(32);
  const wallets={agent:to58(Buffer.alloc(32,1)),carrier:to58(Buffer.alloc(32,2))};
  const signature=to58(Buffer.alloc(64,1));
  const part={signature,status:'confirmed',memo:'payload withheld',updatedAt:at,feeLamports:5000};
  const ex={privacy:'commitment-v1',id,status:'confirmed',createdAt:at,updatedAt:at,readings:[{temp:7.8}],
    request:{parts:[part]},reply:{parts:[{...part,memo:'c203'+id.replaceAll('-','')+digest}]}};
  const state={network:'devnet',wallets,exchange:ex};
  const out=walletActivity(state).exchange;
  assert.deepEqual(out.legs[0],{kind:'request',status:'confirmed',signature,at,feeLamports:5000});
  assert.equal(out.legs[1].fingerprint,digest);
  assert.doesNotMatch(JSON.stringify(out),/payload withheld|readings|temp|7\.8/);
  ex.reply.parts[0].memo='sensor reading';
  assert.throws(()=>walletActivity(state));
  ex.privacy=undefined;
  assert.equal(walletActivity(state).exchange,null);
  ex.privacy='commitment-v1';ex.status='publishing';ex.reply.parts=[];
  assert.deepEqual(walletActivity(state).exchange.legs[1],{kind:'reply',status:'waiting'});
});
