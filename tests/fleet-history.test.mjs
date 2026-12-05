import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {openFleetHistory,verifiedHistory} from '../carrier/history.mjs';
import historyApi from '../api/fleet-history.mjs';
import { sellerCookie } from '../lib/seller-session.mjs';

test('Pi collects a rolling ten-minute history, marks startup reconstruction and preserves missed buckets', t=>{
  let now=Date.UTC(2026,11,5,12,0,0);
  t.mock.timers.enable({apis:['setInterval']});
  let sampleCount=0;
  const history=openFleetHistory(()=>now,()=>({temp:4+(sampleCount++%2),door:'closed'}));t.after(history.close);
  const start=history.read();
  assert.equal(start.trucks.length,50);assert.equal(start.trucks[0].readings.length,101);
  assert.equal(start.reconstructedBefore,start.to);
  const initial=sampleCount;
  now+=6000;t.mock.timers.tick(6000);
  assert.equal(sampleCount,initial+50,'sampling continues before anyone requests a report');
  assert.equal(history.read().trucks[0].readings.length,101);assert.equal(sampleCount,initial+50);
  now+=600000;t.mock.timers.tick(6000);
  const resumed=history.read();
  assert.equal(resumed.reconstructedBefore,null);assert.equal(resumed.trucks[0].readings.length,2);
});

test('only a seller can read verified fleet history, including the seller’s own paid truck',async t=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const pin=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const history=openFleetHistory();t.after(history.close);
  const payload=history.read();
  const envelope={payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64')};
  assert.equal(verifiedHistory(envelope,pin),payload);
  assert.throws(()=>verifiedHistory(envelope,pin,Date.now()+60000));
  const vars={STRAWBERRY_TOKEN:'x'.repeat(32),STRAWBERRY_ORIGIN:'https://carrier.test',STRAWBERRY_PUBLIC_KEY:pin,SELLER_PASSWORD:'s'.repeat(40)};
  for(const [k,v] of Object.entries(vars)){
    const old=process.env[k];process.env[k]=v;t.after(()=>{if(old===undefined)delete process.env[k];else process.env[k]=old;});
  }
  t.mock.method(globalThis,'fetch',async url=>{
    if(String(url)==='https://carrier.test/v1/fleet/history')return Response.json(envelope);
    throw Error('No wallet access');
  });
  const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
  await historyApi({method:'GET',headers:{}},res);
  assert.equal(res.code,401);assert.equal(res.data.trucks,undefined);
  const request={method:'GET',headers:{cookie:sellerCookie().split(';')[0]}};
  await historyApi(request,res);
  assert.equal(res.code,200);assert.equal(res.data.trucks.length,50);assert.deepEqual(res.data.restrictedTrips,[]);
  payload.trucks[0].readings[0].temp=99;
  await historyApi(request,res);assert.equal(res.code,503);
});
