import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPairSync, randomUUID, sign} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openAgreements, validAgreementAction, verifiedAgreement} from '../carrier/agreement.mjs';
import agreementApi from '../api/agreement.mjs';

function demo(t) {
  const directory=mkdtempSync(join(tmpdir(),'cold-relay-agreement-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  let now=Date.now(),fail=false;
  const calls=[];
  const options={directory,clock:()=>now,getEvidence:tripId=>({tripId}),
    async runVm(current,evidence) {
      calls.push([current.id,!!evidence]);
      if(fail) throw Error('Evidence unavailable');
      const review=evidence?.tripId==='TRK-072', status=!evidence?'funded':review?'review':'paid';
      return {status,heldMicros:status==='paid'?0:1_000_000,paidMicros:status==='paid'?1_000_000:0,fingerprint:evidence?'f'.repeat(64):null};
    }};
  const load=()=>{const desk=openAgreements(options);t.after(desk.close);return desk;};
  return {directory,load,desk:load(),calls,advance:ms=>{now+=ms;},fail:b=>{fail=b;}};
}
const create=(tripId,previousId=null)=>({action:'create',id:randomUUID(),previousId,tripId});
test('seller proposals, shared buyer reservation, early dispute, persisted arrival and clean release',async t=>{
  const f=demo(t),warm=create('TRK-072'),fund={action:'fund',id:warm.id};
  const {desk}=f;
  assert.equal(await desk.apply(warm),200);
  assert.equal(desk.snapshot().agreement.status,'proposed');
  assert.equal(await desk.apply({...warm,tripId:'TRK-081'}),409);
  assert.equal(await desk.apply(create('TRK-081')),409);
  assert.deepEqual(await Promise.all([desk.apply(fund),desk.apply(fund)]),[200,200]);
  assert.equal(f.calls.length,1);
  assert.equal(desk.snapshot().agreement.vmStatus,'funded');
  f.advance(6000);await desk.check();
  const partial=desk.snapshot().agreement;
  assert.equal(partial.status,'held');assert.equal(partial.reason,'above');assert.ok(partial.checked<71);
  assert.equal(partial.inEscrowMicros,1_000_000);assert.equal(partial.paidMicros,0);
  const safe=create('TRK-081',warm.id);
  assert.equal(await desk.apply(safe),409);
  desk.close();
  f.advance(20_000);
  const restart=f.load();
  f.fail(true);await assert.rejects(restart.check(),/Evidence/);
  assert.equal(restart.snapshot().agreement.inEscrowMicros,1_000_000);
  f.fail(false);await restart.check();
  const held=restart.snapshot().agreement;
  assert.equal(held.status,'held');assert.equal(held.vmStatus,'review');assert.equal(held.checked,71);
  assert.equal(held.inEscrowMicros,1_000_000);
  assert.equal(await restart.apply(safe),200);
  assert.equal(JSON.parse(readFileSync(join(f.directory,'freight-agreement-'+warm.id+'.json'))).vmStatus,'review');
  assert.equal(await restart.apply(fund),409);
  assert.equal(await restart.apply({action:'fund',id:safe.id}),200);
  f.advance(14900);await restart.check();assert.equal(restart.snapshot().agreement.status,'monitoring');
  f.advance(50);await restart.check();
  const paid=restart.snapshot().agreement;
  assert.equal(paid.status,'released');assert.equal(paid.vmStatus,'paid');assert.equal(paid.paidMicros,1_000_000);assert.equal(paid.inEscrowMicros,0);
  assert.equal(await restart.apply({...warm,previousId:safe.id}),409);
});

test('Pi signatures, signed state freshness and gateway validation prevent unverified decisions',async t=>{
  const f=demo(t),warm=create('TRK-072');
  assert.equal(validAgreementAction({...warm,id:[warm.id]}),false);
  assert.equal(validAgreementAction({...warm,amountMicros:2}),false);
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const pin=publicKey.export({format:'der',type:'spki'}).toString('base64');
  const before={...process.env};
  Object.assign(process.env,{STRAWBERRY_TOKEN:'t'.repeat(32),STRAWBERRY_PUBLIC_KEY:pin,STRAWBERRY_ORIGIN:'https://pi.example'});
  t.after(()=>{for(const k of ['STRAWBERRY_TOKEN','STRAWBERRY_PUBLIC_KEY','STRAWBERRY_ORIGIN']){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}});
  let tamper=false;
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'https://pi.example/v1/fleet/agreement');assert.equal(opts.headers.Authorization,'Bearer '+'t'.repeat(32));
    if (opts.method==='POST') {
      const status=await f.desk.apply(JSON.parse(opts.body));if(status!==200) return Response.json({},{status});
    }
    const payload=f.desk.snapshot(),signature=sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64');
    if(tamper)payload.agreement.inEscrowMicros=123;
    return Response.json({payload,signature});
  });
  function call(method,body) {
    let code;
    return new Promise((resolve,reject)=>agreementApi({method,body,headers:{host:'app.example','content-type':'application/json'}},{
      setHeader(){},status(n){code=n;return this;},json(body){resolve({code,body});}
    }).catch(reject));
  }
  assert.equal((await call('GET')).body.agreement,null);
  const posted=await call('POST',warm);
  assert.equal(posted.code,200);assert.equal(posted.body.verified,true);
  assert.equal((await call('POST',{...warm,id:randomUUID()})).code,409);
  const payload=f.desk.snapshot();const signature=sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64');
  assert.throws(()=>verifiedAgreement({payload,signature},pin,Date.now()+60000));
  tamper=true;assert.equal((await call('GET')).code,503);
});
