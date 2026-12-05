import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {openMemoDesk} from '../carrier/memo-exchange.mjs';
import {createCarrierServer} from '../carrier/server.mjs';
import {readSensor} from '../carrier/sensor.mjs';
import {to58} from '../carrier/solana-rpc.mjs';
import {parseTruckRequest} from '../carrier/protocol.mjs';
import {fleetRoutes} from '../public/fleet-routes.mjs';

const agent={address:to58(Buffer.alloc(32,1))},carrier={address:to58(Buffer.alloc(32,2))};
const tripIds=fleetRoutes.map(r=>r.id);
const readings=tripIds.map((id,i)=>readSensor(id,Date.UTC(2026,11,5,12)+i*57,true));

function directory(t) {
  const dir=mkdtempSync(join(tmpdir(),'cold-relay-exchange-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

async function until(test) {
  for (let i=0;i<500;i++) {
    const result=await test();
    if (result) return result;
    await delay(5);
  }
  throw Error('The memo exchange did not settle.');
}

// Prepare deterministic wire fixtures. Each receipt comes from the prepared bytes.
function chain() {
  const prepared=[];
  async function prepare(signer,to,memos) {
    prepared.push({from:signer.address,to,memos});
    return memos.map(memo=>({wire:Buffer.from(memo).toString('base64'),expiry:1200,
      signature:to58(createHash('sha512').update(signer.address+to+memo).digest())}));
  }
  function confirm(record,index,progress) {
    progress({index,status:'submitted',signature:record.signature});
    progress({index,status:'confirmed',signature:record.signature,memo:Buffer.from(record.wire,'base64').toString(),
      slot:700+index,feeLamports:5000,transferLamports:1});
  }
  return {prepared,prepare,confirm,publish:async(records,progress)=>records.forEach((r,i)=>confirm(r,i,progress))};
}

test('returns one devnet lamport, reads the confirmed request before replying and keeps sensor readings off the public ledger', async t=>{
  const stateDir=directory(t),ledger=chain();
  let reads=0,desk;
  desk=openMemoDesk({stateDir,agent,carrier,prepare:ledger.prepare,publish:ledger.publish,readFleet:async request=>{
    const job=desk.snapshot().exchange;
    assert.ok(job.request.parts.every(p=>p.status==='confirmed'));
    assert.equal(ledger.prepared[0].memos.length,1);
    assert.deepEqual(parseTruckRequest(ledger.prepared[0].memos[0]),request.tripIds);
    assert.equal(request.message,JSON.stringify(Array.from({length:50},(_,i)=>71+i)));
    assert.deepEqual(request.tripIds,tripIds);reads++;
    return readings;
  }});
  const first=desk.start();
  assert.equal(desk.start().exchange.id,first.exchange.id);
  await until(()=>desk.snapshot().exchange?.status!=='publishing');
  const {exchange,wallets,nextAllowedAt}=desk.snapshot();
  assert.deepEqual(wallets,{agent:agent.address,carrier:carrier.address});
  assert.equal(exchange.status,'confirmed');
  assert.equal(exchange.readingCount,50);assert.deepEqual(exchange.readings,readings);assert.equal(reads,1);
  assert.deepEqual(ledger.prepared.map(({from,to})=>[from,to]),[[agent.address,carrier.address],[carrier.address,agent.address]]);
  assert.equal(exchange.request.parts.length,1);assert.equal(exchange.reply.parts.length,1);
  const parts=[...exchange.request.parts,...exchange.reply.parts];
  assert.ok(parts.every(p=>p.status==='confirmed'&&p.signature&&p.slot>=700&&p.memo.length<=400));
  assert.equal(parts.reduce((fee,p)=>fee+p.feeLamports,0),10000);
  assert.equal(exchange.privacy,'commitment-v2');
  assert.deepEqual(parts.map(p=>p.transferLamports),[1,1]);
  assert.equal(exchange.fingerprintVerified,true);
  const journal = JSON.parse(readFileSync(join(stateDir,'memo-exchange.json')));
  const expected = createHash('sha256').update(JSON.stringify([exchange.privacy,exchange.id,journal.salt,readings])).digest('base64url');
  assert.deepEqual(JSON.parse(exchange.reply.parts[0].memo),{request:parts[0].signature,proof:expected});
  assert.ok(!JSON.stringify(exchange).includes(journal.salt));
  assert.throws(()=>parseTruckRequest(exchange.reply.parts[0].memo));
  journal.readings[0].temp++;
  writeFileSync(join(stateDir,'memo-exchange.json'),JSON.stringify(journal));
  const reopened=openMemoDesk({stateDir,agent,carrier});
  assert.equal(reopened.snapshot().exchange.fingerprintVerified,false);
  assert.equal(reopened.snapshot().exchange.readings,undefined);
  assert.equal(Date.parse(nextAllowedAt)-Date.parse(exchange.createdAt),90000);
  assert.equal(desk.start().exchange.id,first.exchange.id);
  assert.equal(ledger.prepared.length,2);
  assert.ok(!JSON.stringify(exchange).includes('"wire"'));
});

test('rejects a mismatched partial reply and resumes an interrupted journal using the exact prior wire records', async t=>{
  const stateDir=directory(t), ledger=chain(),journal=join(stateDir,'memo-exchange.json');
  let replyAttempts=0, restartPoint, sampled=0;
  const desk=openMemoDesk({stateDir,agent,carrier,readFleet:async()=>{sampled++;return readings;},
    prepare:ledger.prepare,backoff:async()=>{},publish:async(records,progress)=>{
      if (Buffer.from(records[0].wire,'base64').toString().startsWith('[')) return ledger.publish(records,progress);
      replyAttempts++;
      assert.deepEqual(JSON.parse(readFileSync(journal)).reply.records,records);
      progress({index:0,status:'submitted',signature:records[0].signature});
      restartPoint=readFileSync(journal);
      progress({index:0,status:'confirmed',signature:records[0].signature,memo:'changed in transit',slot:999,feeLamports:5000});
    }});
  desk.start();
  await until(()=>desk.snapshot().exchange?.status==='failed');
  const failed=desk.snapshot().exchange;
  assert.equal(replyAttempts,3);assert.equal(failed.reply.parts[0].status,'submitted');
  assert.ok(failed.reply.parts.slice(1).every(p=>p.status!=='confirmed'));
  assert.equal(failed.readings,undefined);
  const state=JSON.parse(restartPoint);
  assert.equal(state.status,'publishing');
  const resumedDir=directory(t);
  writeFileSync(join(resumedDir,'memo-exchange.json'),restartPoint);
  let replays=0;
  const resumed=openMemoDesk({stateDir:resumedDir,agent,carrier,backoff:async()=>{},
    prepare:()=>assert.fail('re-signed after restart'),readFleet:()=>assert.fail('re-polled after restart'),
    publish:async(records,progress)=>{
      replays++;assert.deepEqual(records,state.reply.records);return ledger.publish(records,progress);
    }});
  await until(()=>resumed.snapshot().exchange.status!=='publishing');
  const result=resumed.snapshot().exchange;
  assert.equal(replays,1);assert.equal(sampled,1);assert.equal(result.id,failed.id);
  assert.equal(result.status,'confirmed');assert.deepEqual(result.readings,readings);
  assert.deepEqual(result.reply.parts.map(p=>p.signature),state.reply.records.map(r=>r.signature));
});

test('concurrent HTTP publish clicks share the same Pi job before any transaction is signed', async t=>{
  const freshKey=()=>generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64');
  const token='demo-memo-exchange-test-token'.repeat(2);
  const server=createCarrierServer({stateDir:directory(t),token,signingKey:freshKey(),settlementWallet:carrier.address,
    memoKeys:{agent:freshKey(),carrier:freshKey()}});
  let prepares=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(new URL(url).hostname,'api.devnet.solana.com');
    assert.equal(JSON.parse(options.body).method,'getLatestBlockhash');prepares++;
    await gate;return Response.json({jsonrpc:'2.0',id:1,error:{code:-1}});
  });
  function api(method,body={}) {
    const req=Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{url:'/v1/fleet/memos',method,headers:{'content-type':'application/json',authorization:'Bearer '+token}});
    return new Promise(resolve=>{
      let status;
      server.emit('request',req,{writeHead(code){status=code;},end(raw){resolve({status,body:JSON.parse(raw)});}});
    });
  }
  const replies=await Promise.all([api('POST',{action:'publish'}),api('POST',{action:'publish'})]);
  assert.ok(replies.every(r=>r.status===202));
  assert.equal(replies[0].body.exchange.id,replies[1].body.exchange.id);
  await until(()=>prepares===1);release();
  await until(async()=>(await api('GET')).body.exchange.status==='failed');
  assert.equal(prepares,1);
});
