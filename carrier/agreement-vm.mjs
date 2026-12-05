import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LiteSVM, FailedTransactionMetadata } from 'litesvm';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { AccountLayout, MintLayout, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { booking, checkEvidence, fundInstructions, mint, publishReportInstructions, readReport, readEscrow, reportSize, settleInstructions, stateSize } from '../lib/dock-escrow.mjs';

const compiled = readFileSync(new URL('../programs/dock/cold_relay_dock.so', import.meta.url));
const program = new PublicKey(createHash('sha256').update(compiled).digest());
const deposit = 1_000_000n;

// Only an in-process Solana ledger can spend these deterministic demonstration tokens.
export async function runAgreementVm({ id, tripId, arrivalMs, carrierAddress, piPublicKey, evidence }) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || !['TRK-072','TRK-081'].includes(tripId) ||
      !Number.isSafeInteger(arrivalMs) || arrivalMs<=0 || arrivalMs%1000) throw Error('Invalid demo agreement.');
  const pi = createPublicKey({ key:Buffer.from(piPublicKey,'base64'), type:'spki', format:'der' });
  if (pi.asymmetricKeyType!=='ed25519') throw Error('Invalid demo evidence key.');
  const oracle = new PublicKey(pi.export({format:'der',type:'spki'}).subarray(-32));
  const buyer = Keypair.fromSeed(createHash('sha256').update('cold-relay-local-only:'+id).digest());
  const arrival = arrivalMs/1000, b = await booking(program,buyer.publicKey,new PublicKey(carrierAddress),oracle,tripId,arrival);
  const vm = new LiteSVM();
  vm.addProgram(program,compiled);
  vm.airdrop(buyer.publicKey,1_000_000_000n);
  const rent = size => Number(vm.minimumBalanceForRentExemption(BigInt(size)));
  function tokenFixture(address,layout,fields) {
    const data=Buffer.alloc(layout.span);layout.encode(fields,data);
    vm.setAccount(address,{owner:TOKEN_PROGRAM_ID,executable:false,lamports:rent(data.length),data});
  }
  tokenFixture(mint,MintLayout,{mintAuthorityOption:0,mintAuthority:PublicKey.default,supply:deposit,decimals:6,isInitialized:true,freezeAuthorityOption:0,freezeAuthority:PublicKey.default});
  tokenFixture(b.source,AccountLayout,{mint,owner:buyer.publicKey,amount:deposit,delegateOption:0,delegate:PublicKey.default,state:1,
    isNativeOption:0,isNative:0n,delegatedAmount:0n,closeAuthorityOption:0,closeAuthority:PublicKey.default});
  function sendAt(time,instructions) {
    const clock=vm.getClock();clock.unixTimestamp=BigInt(time);vm.setClock(clock);
    vm.expireBlockhash();
    const tx=new Transaction({feePayer:buyer.publicKey,recentBlockhash:vm.latestBlockhash()}).add(...instructions);
    tx.sign(buyer);
    if (vm.sendTransaction(tx) instanceof FailedTransactionMetadata) throw Error('Local Solana escrow rejected the transaction.');
  }
  sendAt(arrival-1,fundInstructions(b,rent(stateSize)));
  if (evidence) {
    const proof=checkEvidence(b,evidence,piPublicKey);
    sendAt(arrival,publishReportInstructions(b,proof,rent(reportSize)));
    if (readReport(b,vm.getAccount(b.report))?.fingerprint!==proof.fingerprint) throw Error('Local report publication mismatch.');
    sendAt(arrival,settleInstructions(b));
  }
  const state=readEscrow(b,vm.getAccount(b.state));
  const units=address=>{ const a=vm.getAccount(address);return a?AccountLayout.decode(Buffer.from(a.data)).amount:0n; };
  if (units(b.vault)!==BigInt(state.heldMicros) || units(b.destination)!==BigInt(state.paidMicros) ||
      units(b.source)!==0n || BigInt(state.heldMicros+state.paidMicros)!==deposit) throw Error('Local escrow balance mismatch.');
  return state;
}
