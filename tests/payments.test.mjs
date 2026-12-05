import assert from 'node:assert/strict';
import test from 'node:test';
import access from '../api/access.mjs';
import { carrier, getReceipt, mint, payer, piJourneyId, piCarrierWallet, purchase } from '../lib/payments.mjs';

const trip = 'TRK-042';
const wallet = { id: 'cwlt_demo', walletId: 'privy_eb6tq0s42a31i2xh07lqczqy', publicKey: payer, isRuntimeExecutionAllowed: true };
const transfer = {
  id: 'xfr_demo', custodyWalletId: wallet.id, providerWalletId: wallet.walletId,
  source: payer, destination: carrier, direction: 'outbound', amount: '0.010000',
  memo: 'cold-relay-20261205-' + trip, token: mint, status: 'finalized', signature: '2'.repeat(88),
};

function provider(t, rows, execute, wallets = [wallet]) {
  const originalKey = process.env.SDP_API_KEY;
  process.env.SDP_API_KEY = 'fixture';
  t.after(() => { if (originalKey === undefined) delete process.env.SDP_API_KEY; else process.env.SDP_API_KEY = originalKey; });
  const posts = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { origin, pathname, searchParams } = new URL(url);
    assert.equal(origin, 'https://sdp-api-devnet.solana.com');
    if (pathname === '/v1/wallets') return Response.json({ data: { wallets } });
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

test('Pi journey pays the matched custody recipient once with its own reference and rejects an old-carrier receipt', async t => {
  const original = process.env.PI_CARRIER_WALLET;
  t.after(() => { if (original === undefined) delete process.env.PI_CARRIER_WALLET; else process.env.PI_CARRIER_WALLET = original; });
  const recipient = '2'.repeat(44);
  const recipientWallet = { id: 'cwlt_pi', publicKey: recipient, status: 'active' };
  const rows = [transfer];
  const posts = provider(t, rows, init => {
    const { destination, memo, amount, token } = JSON.parse(init.body);
    assert.equal(destination, recipient);
    assert.equal(token, mint);
    assert.equal(amount, '0.01');
    const row = { ...transfer, destination, memo };
    rows.push(row);
    return Response.json({ data: { transfer: row } });
  }, [wallet, recipientWallet]);
  for (const invalid of ['', payer, carrier, '1'.repeat(33), 'z'.repeat(44)]) {
    process.env.PI_CARRIER_WALLET = invalid;
    assert.throws(() => piCarrierWallet(), /not configured/);
  }
  process.env.PI_CARRIER_WALLET = recipient;
  const quote = await getReceipt(piJourneyId);
  assert.equal(quote.status, 'locked');
  assert.equal(quote.recipient, recipient);
  assert.equal(quote.payer, payer);
  assert.notEqual(quote.memo, transfer.memo);
  await purchase(piJourneyId);
  assert.equal((await purchase(piJourneyId)).reused, true);
  rows[1].destination = carrier;
  await assert.rejects(purchase(piJourneyId), /does not match/);
  recipientWallet.status = 'inactive';
  await assert.rejects(purchase(piJourneyId), /active wallet/);
  assert.equal((await getReceipt(trip)).status, 'confirmed');
  assert.equal(posts.length, 1);
});
