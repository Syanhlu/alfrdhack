import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {setTimeout as sleep} from 'node:timers/promises';
import agreementApi from '../api/agreement.mjs';
import {createCarrierServer} from '../carrier/server.mjs';
import {openPresenterDemos} from '../carrier/agreement.mjs';
import {arrivedAt} from '../carrier/dock.mjs';

test('one click starts a separate signed presenter replay; a real program keeps 1 USDC when the demo crosses 6°C',async t=>{
  const stateDir=mkdtempSync(join(tmpdir(),'overheat-'));
  t.after(()=>rmSync(stateDir,{recursive:true,force:true}));
  const keys=generateKeyPairSync('ed25519');
  const token='isolated-presenter-fixture-'.repeat(2);
  const opts={stateDir,token,signingKey:keys.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'),
    settlementWallet:'ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN',clock:()=>now};
  let now=arrivedAt+1000;
  t.mock.method(Date,'now',()=>now);
  const pinned=keys.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const before={...process.env};
  Object.assign(process.env,{STRAWBERRY_TOKEN:token,STRAWBERRY_ORIGIN:'https://pi.example',STRAWBERRY_PUBLIC_KEY:pinned});
  t.after(()=>{for(const k of ['STRAWBERRY_TOKEN','STRAWBERRY_ORIGIN','STRAWBERRY_PUBLIC_KEY']){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}});
  let server=createCarrierServer(opts);
  t.after(()=>server.emit('close'));
  let tamper=false;
  function pi(url,{method,body,headers}) {
    const req=Readable.from(body?[Buffer.from(body)]:[]);
    Object.assign(req,{method,url:new URL(url).pathname,headers:{authorization:headers.Authorization,'content-type':'application/json'}});
    return new Promise(resolve=>{
      let status;
      server.emit('request',req,{writeHead(s){status=s;},end(text){
        const value=JSON.parse(text);
        if(tamper && value.payload?.agreement?.temperatures) value.payload.agreement.temperatures[0]=7.8;
        resolve(Response.json(value,{status}));
      }});
    });
  }
  t.mock.method(globalThis,'fetch',pi);
  function call(query={},method='GET',body) {
    return new Promise((resolve,reject)=>{let code;
      agreementApi({query,method,body,headers:{'content-type':'application/json'}},{
        setHeader(){},status(n){code=n;return this;},json(data){resolve({code,data});}
      }).catch(reject);
    });
  }
  const a=randomUUID(),b=randomUUID(),start={action:'start'};
  assert.equal((await call({demo:a})).code,404);
  assert.equal((await call({demo:['bad']})).code,400);
  assert.equal((await call({demo:a},'POST',{...start,tripId:'TRK-081'})).code,400);
  assert.equal((await pi('https://pi.example/v1/fleet/agreement/demo/'+a,{method:'GET',headers:{}})).status,401);
  let responses=await Promise.all([call({demo:a},'POST',start),call({demo:a},'POST',start)]);
  for(const {data,code} of responses){assert.equal(code,200);assert.equal(data.demo.heldMicros,1000000);assert.equal(data.demo.withheldMicros,0);}
  now+=1000;await sleep(650);
  const opening=(await call({demo:a})).data.demo;
  assert.deepEqual(opening.temperatures,[4.8]);
  now+=500;await sleep(650);
  assert.deepEqual((await call({demo:a})).data.demo,opening);
  now+=10500;await sleep(650);
  const cool=(await call({demo:a})).data.demo;
  assert.equal(cool.checked,19);assert.equal(cool.status,'monitoring');
  await call({demo:b},'POST',start);
  now+=2000;await sleep(650);
  const warm=(await call({demo:a})).data.demo;
  assert.equal(warm.checked,22);assert.equal(warm.temperatures.at(-1),6.1);
  assert.equal(warm.status,'held');assert.equal(warm.vmStatus,'funded');assert.equal(warm.payoutMicros,0);
  assert.ok(warm.checked<71);assert.equal(warm.withheldMicros,1000000);
  assert.equal(warm.temperatures[warm.firstBreachIndex-1],6);assert.equal(warm.temperatures[warm.firstBreachIndex],6.1);
  assert.equal((await call({demo:b})).data.demo.status,'monitoring');
  assert.deepEqual((await call({demo:a},'POST',start)).data.demo,warm);
  assert.equal((await call()).data.agreement,null);
  server.emit('close');server=createCarrierServer(opts);
  now+=34000;await sleep(750);
  const final=(await call({demo:a})).data.demo;
  assert.equal(final.temperatures.length,71);assert.equal(final.vmStatus,'review');assert.match(final.fingerprint,/^[a-f0-9]{64}$/);
  assert.equal(final.payoutMicros,0);assert.equal(final.heldMicros,1000000);
  tamper=true;assert.equal((await call({demo:a})).code,503);
});

test('busy demonstrations are never evicted to accept another presenter',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'overheat-capacity-'));
  const demos=openPresenterDemos({directory,clock:()=>0,getEvidence:()=>null,runVm:async()=>({status:'funded',heldMicros:1000000,paidMicros:0})});
  t.after(()=>{demos.close();rmSync(directory,{recursive:true,force:true});});
  const ids=Array.from({length:64},()=>randomUUID());
  const started=await Promise.all(ids.map(id=>demos.start(id)));
  assert.ok(started.every(s=>s===200));assert.equal(await demos.start(randomUUID()),429);
  assert.equal(await demos.start(ids[0]),200);
  assert.equal((await demos.read(ids[0])).agreement.vmStatus,'funded');
});
