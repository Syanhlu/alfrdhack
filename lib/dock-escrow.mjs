import { createHash, createPublicKey, verify } from 'node:crypto';
import { PublicKey, SystemProgram, TransactionInstruction, Ed25519Program, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { mint as mintAddress } from './payments.mjs';

export const mint = new PublicKey(mintAddress);
export const stateSize = 179;
export const reportSize = 151;
const total = 1_000_000;
const account = (pubkey, isWritable=false, isSigner=false) => ({pubkey,isWritable,isSigner});
const ix = (programId,keys,data) => new TransactionInstruction({programId,keys,data});

export async function booking(program, buyer, carrier, oracle, trip, arrival) {
  const number = Number(trip.slice(4));
  const seed = 'dock-'+number+'-'+arrival;
  const state = await PublicKey.createWithSeed(buyer,seed,program);
  const reportSeed = 'report-'+number+'-'+arrival;
  const report = await PublicKey.createWithSeed(buyer,reportSeed,program);
  const [authority] = PublicKey.findProgramAddressSync([Buffer.from('vault'),state.toBuffer()],program);
  const ata = owner => getAssociatedTokenAddressSync(mint,owner,true);
  return {program,buyer,carrier,oracle,trip,number,arrival,seed,state,reportSeed,report,authority,vault:ata(authority),source:ata(buyer),destination:ata(carrier)};
}
export function fundInstructions(b,rent) {
  const create = SystemProgram.createAccountWithSeed({fromPubkey:b.buyer,newAccountPubkey:b.state,
    basePubkey:b.buyer,seed:b.seed,lamports:rent,space:stateSize,programId:b.program});
  const vault = createAssociatedTokenAccountIdempotentInstruction(b.buyer,b.vault,b.authority,mint);
  const data = Buffer.alloc(74); data[1]=b.number; data.writeBigUInt64LE(BigInt(b.arrival),2);
  b.carrier.toBuffer().copy(data,10); b.oracle.toBuffer().copy(data,42);
  return [create,vault,ix(b.program,[account(b.state,true),account(b.buyer,false,true),account(b.source,true),
    account(b.vault,true),account(mint),account(TOKEN_PROGRAM_ID)],data)];
}
const settlementAccounts = b => [account(b.state,true),account(b.vault,true),account(b.authority),
  account(b.destination,true),account(mint),account(TOKEN_PROGRAM_ID)];

export function checkEvidence(b,envelope,pin=Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),b.oracle.toBuffer()]).toString('base64')) {
  const message=Buffer.from(envelope.message,'base64'), signature=Buffer.from(envelope.signature,'base64');
  const key=createPublicKey({key:Buffer.from(pin,'base64'),type:'spki',format:'der'});
  if (message.length!==87 || message.subarray(0,8).toString()!=='CRDOCK02' || message[8]!==b.number ||
      message[49]!==71 || message[50]>71 || message.readInt16LE(51)!==0 || message.readInt16LE(53)!==60 || !message.subarray(55).some(Boolean) ||
      message.readBigUInt64LE(9)!==BigInt(b.arrival) || !message.subarray(17,49).equals(b.carrier.toBuffer()) ||
      key.asymmetricKeyType!=='ed25519' || !key.export({format:'der',type:'spki'}).subarray(-32).equals(b.oracle.toBuffer()) ||
      signature.length!==64 || !verify(null,message,key,signature)) throw Error('Pi arrival signature or booking mismatch');
  return {message,signature,fingerprint:createHash('sha256').update(message).digest('hex')};
}
export function publishReportInstructions(b,evidence,rent) {
  return [SystemProgram.createAccountWithSeed({fromPubkey:b.buyer,newAccountPubkey:b.report,
    basePubkey:b.buyer,seed:b.reportSeed,lamports:rent,space:reportSize,programId:b.program}),
    Ed25519Program.createInstructionWithPublicKey({publicKey:b.oracle.toBytes(),message:evidence.message,signature:evidence.signature}),
    ix(b.program,[account(b.state,true),account(b.report,true),account(SYSVAR_INSTRUCTIONS_PUBKEY)],Buffer.from([3]))];
}
export function readReport(b,info) {
  if (!info) return null;
  const data=Buffer.from(info.data);
  if (!info.owner.equals(b.program) || data.length!==reportSize) throw Error('Unexpected report account');
  return checkEvidence(b,{message:data.subarray(0,87).toString('base64'),signature:data.subarray(87).toString('base64')});
}
export function settleInstructions(b,relayer=b.buyer) {
  return [createAssociatedTokenAccountIdempotentInstruction(relayer,b.destination,b.carrier,mint),
    ix(b.program,[...settlementAccounts(b),account(b.report)],Buffer.from([1]))];
}
export function resolveInstructions(b,extraMicros) {
  if (!Number.isSafeInteger(extraMicros) || extraMicros<0 || extraMicros>total) throw Error('Invalid resolution amount');
  const data=Buffer.alloc(9); data[0]=2; data.writeBigUInt64LE(BigInt(extraMicros),1);
  return [createAssociatedTokenAccountIdempotentInstruction(b.buyer,b.destination,b.carrier,mint),
    ix(b.program,[...settlementAccounts(b),account(b.buyer,false,true),account(b.carrier,false,true),account(b.source,true)],data)];
}
export function readEscrow(b,info) {
  if (!info) return {status:'unfunded',paidMicros:0,heldMicros:0};
  const s=Buffer.from(info.data);
  if (!info.owner.equals(b.program) || s.length!==stateSize || s[0]<1 || s[0]>5 || s[1]!==b.number ||
      s.readBigUInt64LE(2)!==BigInt(b.arrival) || !s.subarray(11,43).equals(b.buyer.toBuffer()) ||
      !s.subarray(43,75).equals(b.carrier.toBuffer()) || !s.subarray(75,107).equals(b.oracle.toBuffer()) ||
      !s.subarray(107,139).equals(b.vault.toBuffer())) throw Error('Unexpected dock escrow');
  const status=['','funded','paid','claim','review','resolved'][s[0]], paidMicros=Number(s.readBigUInt64LE(139));
  return {status,paidMicros,heldMicros:status==='resolved'?0:total-paidMicros,
    fingerprint:s.subarray(147).some(Boolean)?s.subarray(147).toString('hex'):null};
}
export async function submitDockTransaction(connection, signer, instructions) {
  const block=await connection.getLatestBlockhash('confirmed');
  const tx=new Transaction({feePayer:signer.publicKey,...block}).add(...instructions);
  tx.sign(signer);
  const signature=await connection.sendRawTransaction(tx.serialize(),{preflightCommitment:'confirmed'});
  const result=await connection.confirmTransaction({...block,signature},'confirmed');
  if (result.value.err) throw Error('Devnet rejected the dock transaction');
  return signature;
}
