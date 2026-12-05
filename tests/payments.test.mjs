import assert from 'node:assert/strict';
import test from 'node:test';
import access from '../api/access.mjs';
import { carrier, getReceipt, mint, payer, purchase } from '../lib/payments.mjs';

const trip = 'TRK-042';
const wallet = { id: 'cwlt_demo', walletId: 'privy_eb6tq0s42a31i2xh07lqczqy', publicKey: payer, isRuntimeExecutionAllowed: true };
const transfer = {
  id: 'xfr_demo', custodyWalletId: wallet.id, providerWalletId: wallet.walletId,
  source: payer, destination: carrier, direction: 'outbound', amount: '0.010000',
  memo: 'cold-relay-20261205-' + trip, token: mint, status: 'finalized', signature: '2'.repeat(88),
};

function provider(t, rows, execute) {
  const originalKey = process.env.SDP_API_KEY;
  process.env.SDP_API_KEY = 'fixture';
  t.after(() => { if (originalKey === undefined) delete process.env.SDP_API_KEY; else process.env.SDP_API_KEY = originalKey; });
  const posts = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { origin, pathname, searchParams } = new URL(url);
    assert.equal(origin, 'https://sdp-api-devnet.solana.com');
    if (pathname === '/v1/wallets') return Response.json({ data: { wallets: [wallet] } });
    if (pathname === '/v1/payments/transfers') {
      assert.equal(searchParams.get('custodyWalletId'), wallet.id);
      return Response.json({ data: rows, meta: { hasMore: false } });
    }
    assert.equal(pathname, '/v1/payments/transfers/execute');
    posts.push(init);
    return execute(init);
  });
  return posts;
}

test('the first purchase sends the fixed devnet payment; replay returns the stored receipt', async t => {
  const rows = [];
  const posts = provider(t, rows, () => {
    rows.push(transfer);
    return Response.json({ data: { transfer } });
  });
  assert.equal((await getReceipt(trip)).status, 'locked');
  const paid = await purchase(trip);
  assert.equal(paid.status, 'confirmed');
  assert.ok(paid.explorerUrl.endsWith(transfer.signature + '?cluster=devnet'));
  assert.equal(paid.reused, false);
  assert.deepEqual(await purchase(trip), { ...paid, reused: true });
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].body), { sourceCustodyWalletId: wallet.id, destination: carrier, token: mint, amount: '0.01', memo: transfer.memo });
});

test('concurrent or ambiguous requests carry the same idempotency key', async t => {
  const posts = provider(t, [], () => { throw new Error('socket timeout'); });
  const results = await Promise.all([purchase(trip), purchase(trip)]);
  assert.deepEqual(results.map(r => r.status), ['pending', 'pending']);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].headers['Idempotency-Key'], posts[1].headers['Idempotency-Key']);
});

test('pending, unverified, failed or mismatched records never unlock or trigger a replacement', async t => {
  const rows = [{ ...transfer }];
  const posts = provider(t, rows);
  for (const [status, signature, expected] of [
    ['processing', transfer.signature, 'pending'], ['confirmed', null, 'pending'], ['failed', null, 'failed'],
  ]) {
    Object.assign(rows[0], { status, signature });
    assert.equal((await purchase(trip)).status, expected);
  }
  for (const fields of [{ amount: '1.01' }, { token: 'SOL' }, { destination: payer }, { source: carrier },
    { signature: 'invalid' }, { status: 'new-state' }, { custodyWalletId: 'cwlt_other' }]) {
    rows[0] = { ...transfer, ...fields };
    await assert.rejects(purchase(trip));
  }
  rows.push(transfer);
  await assert.rejects(purchase(trip), /Multiple records/);
  assert.equal(posts.length, 0);
});

test('an unrecognized list cannot trigger a transfer', async t => {
  const posts = provider(t, { transfers: [] });
  await assert.rejects(purchase(trip), /incomplete trip history/);
  assert.equal(posts.length, 0);
});

test('an unreadable history entry cannot trigger a replacement', async t => {
  const posts = provider(t, [{ id: 'xfr_demo' }]);
  await assert.rejects(purchase(trip), /incomplete trip history/);
  assert.equal(posts.length, 0);
});

test('HTTP boundary rejects unknown trips, extra inputs, invalid origins and non-JSON purchases', async () => {
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { return body; } };
  const req = { method: 'POST', headers: { host: 'demo.test', 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, query: {}, body: { tripId: trip } };
  for (const [overrides, expected] of [
    [{ method: 'PATCH' }, 405], [{ body: { tripId: 'bogus' } }, 404],
    [{ body: { tripId: trip, amount: 5 } }, 400], [{ query: { amount: '1' } }, 400],
    [{ headers: { ...req.headers, origin: 'https://other.test' } }, 403],
    [{ headers: { ...req.headers, 'content-type': 'text/plain' } }, 415],
    [{ headers: { ...req.headers, origin: 'https://demo.test' }, body: '{' }, 400],
  ]) {
    await access({ ...req, ...overrides }, res);
    assert.equal(res.code, expected);
  }
});
