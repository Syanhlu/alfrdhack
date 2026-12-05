import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { from58, memoProgram, rpc, to58 } from './solana-rpc.mjs';

const system = Buffer.alloc(32);
const memoAccount = from58(memoProgram);
const transferZero = Buffer.from([2,2,0,1,12,2,0,0,0,0,0,0,0,0,0,0,0]); // System transfer: signer -> recipient.
const transferOne = Buffer.from(transferZero);
transferOne.writeBigUInt64LE(1n,9);
const msgHeader = Buffer.from([1,0,2,4]); // signer, recipient, System, Memo
const maxParts = 32;
const maxMemoBytes = 400;
const validMemo = text => typeof text === 'string' && /^[\x20-\x7e]{1,400}$/.test(text);

export function memoSigner(pkcs8) {
  const key = createPrivateKey({key:Buffer.from(pkcs8, 'base64'), format:'der', type:'pkcs8'});
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected an Ed25519 devnet message signer.');
  const bytes = createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32);
  return {key,address:to58(bytes)};
}

export async function prepareMemoBatch(signer, recipient, memos, request=requestDevnet, transferLamports=1) {
  if (transferLamports !== 1 && transferLamports !== 0) throw Error('Unexpected message transfer amount.');
  const transfer = transferLamports === 1 ? transferOne : transferZero;
  const source = from58(signer.address), target = from58(recipient);
  if (source.length !== 32 || target.length !== 32 || source.equals(target) || target.equals(system) || target.equals(memoAccount)) {
    throw Error('Invalid devnet message wallet pair.');
  }
  if (!Array.isArray(memos) || !memos.length || memos.length > maxParts || !memos.every(validMemo)
      || new Set(memos).size !== memos.length) throw Error('Invalid devnet memo parts.');
  const {value} = await request('getLatestBlockhash', [{commitment:'confirmed'}]);
  const blockhash = from58(value.blockhash);
  if (blockhash.length !== 32 || !Number.isSafeInteger(value.lastValidBlockHeight)) throw Error('Invalid devnet blockhash.');
  return memos.map(memo => {
    const data = Buffer.from(memo);
    // Legacy short-vector length: our ASCII payloads need at most two bytes.
    const len = data.length < 128 ? [data.length] : [(data.length & 127) | 128, data.length >> 7];
    const msg = Buffer.concat([msgHeader, source, target, system, memoAccount, blockhash,
      Buffer.from([2]), transfer, Buffer.from([3,0,...len]), data]);
    const signature = sign(null, msg, signer.key);
    const wire = Buffer.concat([Buffer.from([1]),signature,msg]);
    if (wire.length > 1232) throw Error('Memo transaction exceeds the Solana packet limit.');
    return {signature:to58(signature),wire:wire.toString('base64'),transferLamports,expiry:value.lastValidBlockHeight};
  });
}

// Read the actual Memo instruction in this two-instruction legacy transaction.
function readReceipt(tx, record) {
  const binary = tx?.transaction;
  if (!Array.isArray(binary) || binary[1] !== 'base64' || binary[0] !== record.wire ||
      tx.meta?.err !== null || !Number.isSafeInteger(tx.meta.fee) || tx.meta.fee < 0 || !Number.isSafeInteger(tx.slot)) {
    throw Error('Devnet receipt does not match the signed memo.');
  }
  const bytes = Buffer.from(binary[0], 'base64');
  const signatureEnd = 65, msgStart = signatureEnd;
  const systemStart = msgStart + msgHeader.length + 2 * 32;
  const instructions = systemStart + 3 * 32; // System key, Memo key, recent blockhash
  const transferLamports = record.transferLamports ?? 0; // Existing journal records predate the one-lamport transfer.
  if (transferLamports !== 0 && transferLamports !== 1) throw Error('Invalid recorded transfer.');
  const expectedTransfer = transferLamports ? transferOne : transferZero;
  const memoInstruction = instructions + 1 + expectedTransfer.length;
  if (bytes[0] !== 1 || to58(bytes.subarray(1,signatureEnd)) !== record.signature ||
      !bytes.subarray(msgStart,msgStart+4).equals(msgHeader) || !bytes.subarray(systemStart,systemStart+32).equals(system) ||
      !bytes.subarray(systemStart+32,systemStart+64).equals(memoAccount) || bytes[instructions] !== 2 ||
      !bytes.subarray(instructions+1,memoInstruction).equals(expectedTransfer) || bytes[memoInstruction] !== 3 || bytes[memoInstruction+1] !== 0) {
    throw Error('Invalid devnet memo instructions.');
  }
  let i = memoInstruction + 2;
  let length = bytes[i++];
  if (length & 128) length = (length & 127) + (bytes[i++] << 7);
  const memo = bytes.subarray(i).toString('utf8');
  if (length > maxMemoBytes || length !== bytes.length - i || !validMemo(memo)) throw Error('Invalid on-chain memo text.');
  return {signature:record.signature,slot:tx.slot,transferLamports,feeLamports:tx.meta.fee,memo};
}

let nextRpcAt = 0;
async function requestDevnet(method, params) {
  for (let attempt = 0; ; attempt++) {
    const at = Math.max(Date.now(), nextRpcAt);
    nextRpcAt = at + 300;
    if (at > Date.now()) await delay(at - Date.now());
    try { return await rpc(method, params); }
    catch (error) {
      if (error.status !== 429 || attempt >= 2) throw error;
      const backoff = Math.max(1000 * (2 ** attempt), error.retryAfterMs || 0);
      if (backoff > 10000) throw error;
      nextRpcAt = Math.max(nextRpcAt, Date.now() + backoff);
    }
  }
}

// Persist prepared records before calling. A retry only ever broadcasts their original bytes.
export async function publishMemoBatch(records, onProgress=()=>{}, request=requestDevnet) {
  if (!Array.isArray(records) || !records.length || records.length > maxParts) throw Error('Invalid devnet batch.');
  const signatures = records.map(record => record.signature);
  const status = await request('getSignatureStatuses',[signatures,{searchTransactionHistory:true}]);
  if (!Array.isArray(status?.value) || status.value.length !== records.length) throw Error('Incomplete devnet signature statuses.');
  const height = status.value.includes(null) ? await request('getBlockHeight',[{commitment:'confirmed'}]) : 0;
  if (!Number.isSafeInteger(height)) throw Error('Invalid devnet block height.');
  for (const [index,record] of records.entries()) {
    const seen = status.value[index];
    if (seen?.err) throw Error('Devnet rejected memo ' + record.signature);
    if (!seen) {
      if (height > record.expiry) throw Error('The original memo is no longer eligible for broadcast. Check its signature on devnet.');
      const signature = await request('sendTransaction',[record.wire,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:3}]);
      if (signature !== record.signature) throw Error('Devnet returned a different signature.');
    }
    await onProgress({index,signature:record.signature,status:'submitted'});
  }

  const receipts = new Array(records.length);
  const deadline = Date.now()+30000;
  let missing = records.length;
  while (missing) {
    for (const [index,record] of records.entries()) {
      if (receipts[index]) continue;
      const tx = await request('getTransaction',[record.signature,{encoding:'base64',commitment:'confirmed',maxSupportedTransactionVersion:0}]);
      if (tx === null) continue;
      receipts[index] = readReceipt(tx,record);
      missing--;
      await onProgress({index,status:'confirmed',...receipts[index]});
    }
    if (missing) {
      if (Date.now() >= deadline) throw Error('Devnet confirmation is pending. Check the original signatures.');
      await delay(850);
    }
  }
  return receipts;
}
