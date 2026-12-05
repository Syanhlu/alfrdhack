import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dockEvidence, arrivedAt } from '../../carrier/dock.mjs';
import { runAgreementVm } from '../../carrier/agreement-vm.mjs';
import { to58 } from '../../carrier/solana-rpc.mjs';

test('the website demo executes its deposit and signed decisions with the compiled escrow program', async t=>{
  const key=generateKeyPairSync('ed25519');
  const piPublicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const directory=mkdtempSync(join(tmpdir(),'agreement-vm-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const carrierAddress=to58(Buffer.alloc(32,9));
  for(const [tripId,expected] of [['TRK-081','paid'],['TRK-072','review']]) {
    const input={id:randomUUID(),tripId,arrivalMs:arrivedAt,carrierAddress,piPublicKey};
    assert.deepEqual(await runAgreementVm(input),{status:'funded',paidMicros:0,heldMicros:1_000_000,fingerprint:null});
    const evidence=dockEvidence(tripId,carrierAddress,key.privateKey,directory,arrivedAt);
    const outcome=await runAgreementVm({...input,evidence});
    assert.equal(outcome.status,expected);
    assert.equal(outcome.heldMicros,expected==='review'?1_000_000:0);
    assert.equal(outcome.paidMicros,expected==='paid'?1_000_000:0);
    assert.match(outcome.fingerprint,/^[a-f0-9]{64}$/);
    assert.deepEqual(await runAgreementVm({...input,evidence}),outcome);
    await assert.rejects(runAgreementVm({...input,evidence:{...evidence,signature:Buffer.alloc(64).toString('base64')}}),/signature/);
  }
});
