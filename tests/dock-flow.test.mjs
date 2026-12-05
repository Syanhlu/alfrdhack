import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {Keypair,PublicKey,Ed25519Program} from '@solana/web3.js';
import {runDock} from '../api/dock.mjs';
import {booking,checkEvidence,readReport,stateSize} from '../lib/dock-escrow.mjs';

async function fixture(excursions=0) {
  const keys=generateKeyPairSync('ed25519');
  const oracle=new PublicKey(keys.publicKey.export({type:'spki',format:'der'}).subarray(-32));
  const b=await booking(Keypair.generate().publicKey,Keypair.generate().publicKey,
    Keypair.generate().publicKey,oracle,'TRK-081',1796472420);
  const message=Buffer.alloc(87);
  message.write('CRDOCK02');message[8]=b.number;message.writeBigUInt64LE(BigInt(b.arrival),9);
  b.carrier.toBuffer().copy(message,17);message[49]=71;message[50]=excursions;
  message.writeInt16LE(60,53);createHash('sha256').update('private record').digest().copy(message,55);
  const proof=checkEvidence(b,{message:message.toString('base64'),signature:sign(null,message,keys.privateKey).toString('base64')});
  let escrow=null, report=null;
  const calls=[];
  const deps={
    account:async()=>escrow,reportAccount:async()=>report,rent:async()=>1,reportRent:async()=>1,
    evidence:async()=>proof,
    send:async instructions=>{
      const instruction=instructions.at(-1), op=instruction.data[0];calls.push(op);
      if(op===0) {
        const data=Buffer.alloc(stateSize);data[0]=1;data[1]=b.number;data.writeBigUInt64LE(BigInt(b.arrival),2);
        b.buyer.toBuffer().copy(data,11);b.carrier.toBuffer().copy(data,43);
        b.oracle.toBuffer().copy(data,75);b.vault.toBuffer().copy(data,107);
        escrow={owner:b.program,data};
      } else if(op===3) {
        report={owner:b.program,data:Buffer.concat([proof.message,proof.signature])};
      } else if(op===1) {
        assert.ok(report,'settlement requires a previously published report');
        assert.ok(instruction.keys.some(k=>k.pubkey.equals(b.report) && !k.isWritable));
        assert.ok(instructions.every(ix=>!ix.programId.equals(Ed25519Program.programId)),
          'settlement must not resubmit off-chain signed evidence');
        escrow.data[0]=excursions?4:2;
        escrow.data.writeBigUInt64LE(excursions?0n:1_000_000n,139);
        Buffer.from(proof.fingerprint,'hex').copy(escrow.data,147);
      }
    }
  };
  return {b,deps,calls,proof,getReport:()=>report};
}

test('dock publishes before settling; read-only checks and completed retries do not send',async()=>{
  for(const excursions of [0,1]) {
    const {b,deps,calls}=await fixture(excursions);
    assert.equal((await runDock(b,deps,false)).status,'unfunded');
    assert.deepEqual(calls,[]);
    const state=await runDock(b,deps,true);
    assert.equal(state.status,excursions?'review':'paid');assert.equal(state.reportPublished,true);
    assert.deepEqual(calls,[0,3,1]);
    await runDock(b,deps,true);
    assert.deepEqual(calls,[0,3,1]);
  }
});

test('published report survives interrupted settlement and resumes without contacting Pi',async()=>{
  const {b,deps,calls}=await fixture();
  const send=deps.send;
  deps.send=async instructions=>{
    if(instructions.at(-1).data[0]===1) throw Error('RPC unavailable');
    await send(instructions);
  };
  await assert.rejects(runDock(b,deps,true),/RPC unavailable/);
  assert.deepEqual(calls,[0,3]);
  assert.equal((await runDock(b,deps,false)).reportPublished,true);
  deps.evidence=async()=>{throw Error('Pi offline');};deps.send=send;
  assert.equal((await runDock(b,deps,true)).status,'paid');
  assert.deepEqual(calls,[0,3,1]);
});

test('lost publication and settlement acknowledgements reconcile from chain without resending',async()=>{
  const {b,deps,calls}=await fixture();
  const send=deps.send;
  deps.send=async instructions=>{await send(instructions);throw Error('Connection lost');};
  assert.equal((await runDock(b,deps,true)).status,'paid');
  assert.deepEqual(calls,[0,3,1]);
});

test('missing publication confirmation never sends settlement',async()=>{
  const {b,deps,calls}=await fixture();
  const send=deps.send;
  deps.send=async instructions=>{if(instructions.at(-1).data[0]!==3) await send(instructions);};
  await assert.rejects(runDock(b,deps,true),/publication not confirmed/);
  assert.deepEqual(calls,[0]);
});

test('stored report reader rejects altered signatures, wrong owners and mismatched bookings',async()=>{
  const {b,deps,getReport,proof}=await fixture();
  await runDock(b,deps,true);
  const stored=getReport();
  assert.equal(readReport(b,stored).fingerprint,proof.fingerprint);
  assert.throws(()=>readReport(b,{...stored,owner:Keypair.generate().publicKey}),/Unexpected report/);
  const data=Buffer.from(stored.data);data[87]^=1;
  assert.throws(()=>readReport(b,{...stored,data}),/signature or booking mismatch/);
  assert.throws(()=>readReport({...b,number:72},stored),/signature or booking mismatch/);
});
