import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicKey,generateKeyPairSync,verify} from 'node:crypto';
import {memoSigner,prepareMemoBatch,publishMemoBatch} from '../carrier/memo-chain.mjs';
import {from58,to58} from '../carrier/solana-rpc.mjs';

const key = generateKeyPairSync('ed25519').privateKey;
const signer = memoSigner(key.export({format:'der',type:'pkcs8'}).toString('base64'));
const receiver = to58(Buffer.alloc(32,18));
const blockhash = to58(Buffer.alloc(32,33));
const recent = async method => {assert.equal(method,'getLatestBlockhash');return {value:{blockhash,lastValidBlockHeight:100}};};

test('publishes short and multipart ASCII memos with one signature, a one-lamport transfer, verified wire, and actual fee', async () => {
  const memos = ['01','a'.repeat(127),'b'.repeat(128),'c'.repeat(400)];
  const records = await prepareMemoBatch(signer,receiver,memos,recent);
  for (const record of records) {
    const raw = Buffer.from(record.wire,'base64');
    assert.equal(raw[0],1);
    assert.equal(raw.subarray(69,101).toString('hex'),from58(signer.address).toString('hex'));
    assert.deepEqual(raw.subarray(101,133),from58(receiver));
    assert.equal(to58(raw.subarray(1,65)),record.signature);
    assert.equal(verify(null,raw.subarray(65),createPublicKey(key),raw.subarray(1,65)),true);
    assert.equal(raw.readBigUInt64LE(65+4+5*32+1+9),1n);
    assert.ok(raw.length <= 1232);
  }
  const events=[], sent=[];
  const request=async(method,params)=>{
    switch(method) {
      case 'getSignatureStatuses': return {value:[null,null,null,null]};
      case 'getBlockHeight': return 99;
      case 'sendTransaction': {
        const record = records.find(record=>record.wire===params[0]); sent.push(record.signature); return record.signature;
      }
      case 'getTransaction': return {meta:{err:null,fee:5000},slot:888,transaction:[records.find(r=>r.signature===params[0]).wire,'base64']};
      default: throw Error(method);
    }
  };
  const receipts=await publishMemoBatch(records,evt=>events.push(evt),request);
  assert.deepEqual(sent,records.map(r=>r.signature));
  assert.deepEqual(receipts.map(r=>r.memo),memos);
  assert.deepEqual(receipts.map(r=>r.transferLamports),[1,1,1,1]);
  assert.deepEqual(receipts.map(r=>r.feeLamports),[5000,5000,5000,5000]);
  assert.equal(events.filter(e=>e.status==='confirmed').length,4);
  assert.equal(events.filter(e=>e.status==='submitted').length,4);
});

test('refuses oversized memo, same wallet, expired unsent part, and incorrect confirmed wire', async () => {
  await assert.rejects(prepareMemoBatch(signer,receiver,['x'.repeat(401)],recent),/Invalid devnet memo/);
  await assert.rejects(prepareMemoBatch(signer,signer.address,['01'],recent),/wallet pair/);
  const records=await prepareMemoBatch(signer,receiver,['01'],recent);
  await assert.rejects(publishMemoBatch(records,()=>{},async method=>{
    if (method==='getSignatureStatuses') return {value:[null]};
    assert.equal(method,'getBlockHeight'); return 101;
  }),/no longer eligible/);
  await assert.rejects(publishMemoBatch(records,()=>{},async method=>{
    if (method==='getSignatureStatuses') return {value:[{err:null,confirmationStatus:'confirmed'}]};
    assert.equal(method,'getTransaction'); return {meta:{err:null,fee:5000},slot:1,transaction:['other','base64']};
  }),/does not match/);
});

test('recovering a batch resumes its existing confirmed bytes without signing or paying twice', async () => {
  const [existing,newPart]=await prepareMemoBatch(signer,receiver,['01','02'],recent);
  const sent=[];
  const request=async(method,params)=>{
    if (method==='getSignatureStatuses') return {value:[{err:null,confirmationStatus:'confirmed'},null]};
    if (method==='getBlockHeight') return 50;
    if (method==='sendTransaction') {sent.push(params[0]);return newPart.signature;}
    assert.equal(method,'getTransaction');
    return {slot:12,transaction:[params[0]===existing.signature?existing.wire:newPart.wire,'base64'],meta:{err:null,fee:5000}};
  };
  const receipts=await publishMemoBatch([existing,newPart],()=>{},request);
  assert.deepEqual(sent,[newPart.wire]);
  assert.deepEqual(receipts.map(r=>r.signature),[existing.signature,newPart.signature]);
});

test('resumes existing zero-lamport journal records with their original instruction', async()=>{
  const records=await prepareMemoBatch(signer,receiver,['archived request'],recent,0);
  delete records[0].transferLamports;
  const check=()=>publishMemoBatch(records,()=>{},async method=>method==='getSignatureStatuses' ? {value:[{err:null}]} :
    {slot:888,meta:{err:null,fee:5000},transaction:[records[0].wire,'base64']});
  assert.equal((await check())[0].transferLamports,0);
  records[0].transferLamports=1;
  await assert.rejects(check(),/Invalid devnet memo instructions/);
});
