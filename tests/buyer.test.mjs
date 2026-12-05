import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { openFleetHistory } from '../carrier/history.mjs';
import { mint, payer } from '../lib/payments.mjs';
import buyer from '../api/buyer.mjs';

test('buyer sees only two booked journey outcomes; a finalized matching pass unlocks only the outcome', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const recipient = '2'.repeat(44), signature = '2'.repeat(88);
  const wallet = { id: 'cwlt_buyer', walletId: 'privy_eb6tq0s42a31i2xh07lqczqy', publicKey: payer };
  const env = { STRAWBERRY_TOKEN:'t'.repeat(40), STRAWBERRY_ORIGIN:'https://carrier.test',
    STRAWBERRY_PUBLIC_KEY:publicKey.export({ type:'spki', format:'der' }).toString('base64'),
    SDP_API_KEY:'fixture', PI_CARRIER_WALLET:recipient };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key]; process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const history = openFleetHistory(Date.now, id => ({ temp:id === 'TRK-072' ? 8.1 : 4.3, door:'closed' }));
  t.after(history.close);
  const payload = history.read(); payload.reconstructedBefore = null;
  let signed = sign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString('base64');
  const receipt = { id:'transfer', custodyWalletId:wallet.id, providerWalletId:wallet.walletId,
    direction:'outbound', source:payer, destination:recipient, memo:'cold-relay-pi-20261205-PI-072',
    token:mint, amount:'0.01', status:'confirmed', signature };
  const balance = (owner, amount) => ({ owner, mint, uiTokenAmount:{ decimals:6, amount } });
  const tx = { transaction:{ signatures:[signature] }, slot:1, meta:{ err:null, fee:5000,
    preTokenBalances:[balance(payer,'10000')], postTokenBalances:[balance(recipient,'10000')] } };
  let transfers = [], rpcResult = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    if (target.origin === env.STRAWBERRY_ORIGIN) {
      assert.equal(target.pathname, '/v1/fleet/history');
      assert.equal(options.headers.Authorization, 'Bearer '+env.STRAWBERRY_TOKEN);
      return Response.json({ payload, signature:signed });
    }
    if (target.pathname === '/v1/wallets') return Response.json({ data:{ wallets:[wallet,{ publicKey:recipient,status:'active' }] } });
    if (target.pathname === '/v1/payments/transfers') return Response.json({ data:transfers, meta:{hasMore:false} });
    assert.equal(target.origin, 'https://api.devnet.solana.com');
    assert.equal(JSON.parse(options.body).params[1].commitment, 'finalized');
    return Response.json({ id:1,result:rpcResult });
  });
  const res = { setHeader(){}, status(code){this.code=code;return this;}, json(data){this.data=data;} };
  const refresh = () => buyer({ method:'GET' }, res);
  await refresh();
  assert.equal(res.code,200);
  assert.deepEqual(res.data.journeys.map(j => [j.tripId,j.access,j.status]), [
    ['TRK-071','included','clear'], ['TRK-072','available','restricted'],
  ]);
  transfers = [receipt]; await refresh();
  assert.equal(res.data.journeys[1].status,'unknown');
  rpcResult = tx; await refresh();
  assert.deepEqual(Object.keys(res.data).sort(),['asOf','journeys','source']);
  for (const journey of res.data.journeys) {
    assert.deepEqual(Object.keys(journey).sort(),['access','action','from','status','to','tripId']);
  }
  assert.equal(res.data.journeys[1].status,'attention');
  assert.equal(res.data.journeys[1].access,'active');
  assert.doesNotMatch(JSON.stringify(res.data),/°|readings|door|8\.1|4\.3|signature|TRK-073/);
  payload.reconstructedBefore = payload.to;
  signed = sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64');
  await refresh();
  assert.equal(res.data.journeys[1].status,'watch','a reconstructed warm period never triggers an observed-duration alert');
  payload.trucks[0].readings[0].temp = 13;
  await refresh(); assert.equal(res.code,503); assert.deepEqual(Object.keys(res.data),['message']);
  await buyer({ method:'GET', query:{ tripId:'TRK-073' } },res); assert.equal(res.code,400);
  await buyer({ method:'POST' },res); assert.equal(res.code,405);
});
