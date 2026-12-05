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
  let transfers = [], rpcResult = null, holdHistory, holdRpc;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    if (target.origin === env.STRAWBERRY_ORIGIN) {
      assert.equal(target.pathname, '/v1/fleet/history');
      assert.equal(options.headers.Authorization, 'Bearer '+env.STRAWBERRY_TOKEN);
      await holdHistory;
      return Response.json({ payload, signature:signed });
    }
    if (target.pathname === '/v1/wallets') return Response.json({ data:{ wallets:[wallet,{ publicKey:recipient,status:'active' }] } });
    if (target.pathname === '/v1/payments/transfers') return Response.json({ data:transfers, meta:{hasMore:false} });
    assert.equal(target.origin, 'https://api.devnet.solana.com');
    assert.equal(JSON.parse(options.body).params[1].commitment, 'finalized');
    await holdRpc;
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
  const streamRequest = { method:'GET', headers:{ accept:'application/x-ndjson' } };
  function streamResponse() {
    return {frames:[],headers:{},
      setHeader(name,value){this.headers[name]=value;},
      write(data){assert.ok(!this.ended && data.endsWith('\n'));const frame=JSON.parse(data);this.frames.push(frame);this.onFrame?.(frame);},
      end(data){this.write(data);this.ended=true;}
    };
  }
  const stream = streamResponse();
  const carrierGate = Promise.withResolvers(), proofGate = Promise.withResolvers(), accessDone = Promise.withResolvers();
  stream.onFrame = frame=>{if(frame.step==='access' && frame.state==='done')accessDone.resolve();};
  holdHistory = carrierGate.promise; holdRpc = proofGate.promise;
  const reading = buyer(streamRequest,stream);
  assert.deepEqual(stream.frames.map(f=>[f.step,f.state]),[['request','active'],['request','done'],['carrier','active'],['access','active']]);
  proofGate.resolve();
  await accessDone.promise;
  assert.equal(stream.frames.at(-1).step,'access'); assert.equal(stream.frames.at(-1).state,'done');
  assert.ok(!stream.ended,'the carrier response is still outstanding');
  carrierGate.resolve(); await reading;
  holdHistory = undefined; holdRpc = undefined;
  assert.match(stream.headers['Content-Type'],/^application\/x-ndjson/);
  assert.deepEqual(stream.frames.slice(-4).map(f=>[f.type,f.step,f.state]),[
    ['step','carrier','done'],['step','report','active'],['step','report','done'],['complete',undefined,undefined],
  ]);
  const {type,durationMs,...completed} = stream.frames.at(-1);
  assert.deepEqual(completed,res.data);
  let lastMs=-1;
  for (const frame of stream.frames.slice(0,-1)) {
    assert.ok(Number.isFinite(frame.elapsedMs) && frame.elapsedMs>=lastMs);
    lastMs=frame.elapsedMs;
    assert.deepEqual(Object.keys(frame).sort(),['type','step','state','message','elapsedMs',...(frame.state==='active'?[]:['durationMs'])].sort());
    if(frame.state!=='active') assert.ok(Number.isFinite(frame.durationMs) && frame.durationMs>=0);
    assert.doesNotMatch(frame.message,/°|\bdoor\b|latitude|longitude|\d+\.\d+|TRK-073/i);
  }
  assert.ok(durationMs>=lastMs);
  rpcResult=null;
  const pendingProof = streamResponse(); await buyer(streamRequest,pendingProof);
  assert.ok(pendingProof.frames.some(f=>f.step==='access' && f.state==='warning'));
  assert.equal(pendingProof.frames.at(-1).journeys[1].status,'unknown');
  rpcResult=tx;
  payload.reconstructedBefore = payload.to;
  signed = sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64');
  await refresh();
  assert.equal(res.data.journeys[1].status,'watch','a reconstructed warm period never triggers an observed-duration alert');
  payload.trucks[0].readings[0].temp = 13;
  await refresh(); assert.equal(res.code,503); assert.deepEqual(Object.keys(res.data),['message']);
  const bad = streamResponse(); await buyer(streamRequest,bad);
  assert.ok(bad.frames.some(f=>f.step==='carrier' && f.state==='warning'));
  assert.equal(bad.frames.at(-1).type,'error'); assert.deepEqual(Object.keys(bad.frames.at(-1)).sort(),['elapsedMs','message','type']);
  assert.ok(!bad.frames.some(f=>f.step==='report'||f.journeys));
  await buyer({ method:'GET', query:{ tripId:'TRK-073' } },res); assert.equal(res.code,400);
  await buyer({ method:'GET', query:{ activity:'raw' } },res); assert.equal(res.code,400);
  await buyer({ method:'GET', query:{ activity:'wallets', raw:'1' } },res); assert.equal(res.code,400);
  await buyer({ method:'POST' },res); assert.equal(res.code,405);
});
