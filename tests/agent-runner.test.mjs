import assert from 'node:assert/strict';
import test from 'node:test';
import { makeAgentRunner } from '../public/agent-runner.js';
import { trips } from '../lib/telemetry.mjs';

const paid = id => ({ tripId: id, status: 'confirmed', signature: '2'.repeat(88) });
const proof = { status: 'finalized', slot: 1024, buyerDebit: '0.01', carrierCredit: '0.01', feeLamports: 5000 };
function fixture(overrides = {}) {
  const calls = [], events = [];
  const tools = {
    getSelected: () => trips[0], getTrips: () => trips, select: () => {}, onReceipt: () => {},
    fetchTrips: async () => trips,
    receipt: async id => ({ tripId: id, status: 'locked' }),
    review: async () => true, buy: async id => paid(id),
    chain: async () => proof,
    verify: async id => trips.find(trip => trip.id === id),
    draft: (trip, receipt) => ({ subject: trip.id, draft: trip.carrier + (receipt ? ' paid' : '') }),
    ...overrides,
  };
  for (const [name, impl] of Object.entries(tools)) {
    tools[name] = (...args) => { calls.push([name, ...args]); return impl(...args); };
  }
  const run = makeAgentRunner(tools);
  return { run: text => run(text, e => events.push(e)), events, calls, count: n => calls.filter(([name]) => name === n).length };
}

test('an explicit purchase targets the requested trip, pays once and verifies both proofs before drafting', async () => {
  const f = fixture();
  const result = await f.run('Buy the report for truck 18 and draft a carrier email');
  const route = f.calls.map(([name]) => name).filter(n => ['receipt','buy','chain','verify','draft'].includes(n));
  assert.deepEqual(route, ['receipt','buy','chain','verify','draft']);
  assert.deepEqual(f.calls.find(([n]) => n === 'buy'), ['buy','TRK-018']);
  assert.equal(result.draft, 'Fenland Cargo paid');
  assert.match(result.message, /0\.01 devnet USDC/);
  assert.match(result.message, /3.2°C/);
  assert.match(result.explorerUrl, /cluster=devnet$/);
  assert.ok(f.events.some(e => e.node === 'chain' && e.detail?.includes('5000 lamports')));
  assert.ok(f.events.every(e => Number.isFinite(e.at)));
  assert.equal(f.events.find(e => e.proof)?.proof.carrierCredit, '0.01');
});

test('selected trip and cargo aliases work, buy reuses an existing and independently checked receipt', async () => {
  for (const cmd of ['Buy the selected truck’s report', 'Purchase trip access for TRK-042']) {
    const f = fixture({ receipt: async id => paid(id) });
    assert.match((await f.run(cmd)).message, /existing receipt/);
    assert.equal(f.count('buy'), 0);
    assert.equal(f.count('chain'), 1);
    assert.equal(f.count('verify'), 1);
  }
  const f = fixture({ buy: async id => ({ ...paid(id), reused: true })});
  assert.match((await f.run('Buy the report for truck 42')).message, /existing receipt/);
});

test('ordinary queries, negations, conditional payments, unexpected arguments and multiple targets cannot spend', async () => {
  const f = fixture();
  for (const cmd of ['How much to buy this report?', 'Can you buy the report for truck 18?', 'Do not buy the report for truck 42', 'Buy the report for truck 42 if it is warm', 'Buy the report for truck 42 and 18', 'Buy every truck’s report', 'Buy the report for truck 999', 'Buy the NFT for truck 42', 'Buy the report for truck 42 for 99 USDC', 'Buy the report', 'Show the receipt for truck 42', 'Verify the signed report']) {
    await f.run(cmd);
  }
  assert.equal(f.count('buy'), 0);
});

test('fleet and selected truck preview or email commands use telemetry without touching the wallet', async () => {
  const f = fixture();
  assert.match((await f.run('Check all trucks')).message, /TRK-042.*above range\.[\s\S]*TRK-018.*in range\.[\s\S]*TRK-067.*stale reading/);
  const one = await f.run('What is the temperature of truck 18?');
  assert.match(one.message, /TRK-018.*3\.2°C/);
  assert.doesNotMatch(one.message, /TRK-042/);
  assert.equal((await f.run('Draft a carrier email for truck 67')).subject, 'TRK-067');
  assert.equal(f.count('receipt') + f.count('buy'), 0);
});

test('ambiguous POST outcome is reconciled only with the original receipt', async () => {
  let checks = 0;
  const f = fixture({
    buy: async () => { throw Error('disconnected'); },
    receipt: async id => ++checks === 1 ? { tripId:id, status:'locked' } : paid(id),
  });
  const result = await f.run('Pay for the report for truck 18');
  assert.equal(f.count('buy'), 1);
  assert.equal(f.count('receipt'), 2);
  assert.equal(f.count('verify'), 1);
  assert.match(result.message, /Verified/);
});

test('failed receipts, pending finality, bad chain evidence, and invalid reports stop at the corresponding tool', async () => {
  const failed = fixture({ receipt: async id => ({tripId:id,status:'failed',message:'Original transfer failed.'}) });
  assert.match((await failed.run('Buy the report for truck 18')).message, /failed/i);
  assert.equal(failed.count('buy'), 0);
  const pending = fixture({ receipt: async id => paid(id), chain: async () => ({ status:'pending' }) });
  await pending.run('Buy the report for truck 18');
  assert.equal(pending.events.at(-1).phase, 'pending');
  assert.equal(pending.count('verify') + pending.count('buy'), 0);
  const wrong = fixture({ chain: async () => ({ ...proof, buyerDebit:'0.10' }) });
  assert.match((await wrong.run('Buy the report for truck 42')).message, /did not match/);
  assert.equal(wrong.count('verify'), 0);
  const invalid = fixture({ verify: async () => { throw Error('Invalid signature.'); }});
  const result = await invalid.run('Buy the report for truck 18 and draft a carrier email');
  assert.ok(result.explorerUrl);
  assert.match(result.message, /payment has a receipt.*Invalid signature/);
  assert.equal(invalid.count('draft'), 0);
});

test('receipt lookups retain the provider reason and distinguish settlement time from the live read', async () => {
  const outage = fixture({ receipt: async () => ({ status:'unavailable', message:'The payment provider is unavailable.' }) });
  assert.match((await outage.run('Get me the receipt for truck 18')).message, /payment provider is unavailable/);
  assert.equal(outage.count('buy'), 0);
  const f = fixture({ receipt: async id => paid(id), chain: async () => ({...proof, blockTime:1796472000}) });
  await f.run('Get me the receipt for truck 18');
  assert.ok(f.events.some(e => e.node === 'chain' && e.detail?.includes('recorded 2026-12-05 12:00:00 UTC')));
  const attention = await f.run('Which trucks need attention?');
  assert.match(attention.message, /TRK-067/);
  assert.doesNotMatch(attention.message, /TRK-018/);
  assert.match((await f.run('Why is truck 42 flagged?')).message, /Target 2–6°C/);
});

test('a temporarily empty lookup after a disconnected purchase preserves pending access', async () => {
  const f = fixture({ buy: async () => { throw Error('offline'); } });
  const result = await f.run('Buy the report for truck 18');
  assert.equal(f.count('buy'), 1);
  assert.equal(f.calls.filter(([n]) => n === 'onReceipt').at(-1)[2].status, 'pending');
  assert.match(result.message, /unconfirmed/);
});


test('operator can cancel a reviewed purchase and included carriers require no payment', async () => {
  const stopped = fixture({ review: async () => false });
  assert.equal((await stopped.run('Buy the report for truck 72')).cancelled, true);
  assert.equal(stopped.count('buy'), 0);
  const included = fixture({ receipt: async id => ({ tripId: id, status: 'included' }) });
  assert.equal((await included.run('Buy the report for truck 71')).verifiedTrip.id, 'TRK-071');
  assert.equal(included.count('buy') + included.count('review') + included.count('chain'), 0);
  await stopped.run('Buy the strawberry report');
  assert.equal(stopped.count('review'), 1);
});

test('a single journey pass covers updates and unsupported monitoring requests cannot spend', async () => {
  const runner = fixture();
  assert.match((await runner.run('What does truck 72 cost?')).message, /once through delivery/);
  assert.match((await runner.run('What does truck 71 cost?')).message, /with freight/);
  assert.match((await runner.run('Monitor truck 18 until delivery')).message, /71 and 72/);
  assert.equal(runner.count('buy') + runner.count('review'), 0);
});
