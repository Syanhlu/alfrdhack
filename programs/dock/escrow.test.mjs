import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runDock} from '../../api/dock.mjs';
import {LiteSVM,FailedTransactionMetadata} from 'litesvm';
import {Keypair,PublicKey,Transaction} from '@solana/web3.js';
import {AccountLayout,MintLayout,TOKEN_PROGRAM_ID} from '@solana/spl-token';
import {arrivedAt,dockEvidence} from '../../carrier/dock.mjs';
import {mint,booking,stateSize,reportSize,fundInstructions,checkEvidence,publishReportInstructions,readReport,settleInstructions,resolveInstructions,readEscrow} from '../../lib/dock-escrow.mjs';

test('SPL escrow moves the exact funds based on the signed arrival and protects the claim', async t=>{
  const vm=new LiteSVM(), program=Keypair.generate().publicKey;
  vm.addProgram(program,readFileSync(process.env.DOCK_SBF || new URL('./cold_relay_dock.so',import.meta.url)));
  const buyer=Keypair.generate(),carrier=Keypair.generate(),keys=generateKeyPairSync('ed25519');
  const pub=keys.publicKey.export({type:'spki',format:'der'}), oracle=new PublicKey(pub.subarray(-32));
  for (const who of [buyer,carrier]) vm.airdrop(who.publicKey,5_000_000_000n);
  const dir=mkdtempSync(join(tmpdir(),'dock-vm-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
  function time(at) {const clock=vm.getClock();clock.unixTimestamp=BigInt(at);vm.setClock(clock);}
  const arrival=arrivedAt/1000;
  const rent=n=>Number(vm.minimumBalanceForRentExemption(BigInt(n)));
  const fixture=(address,data)=>vm.setAccount(address,{lamports:rent(data.length),executable:false,owner:TOKEN_PROGRAM_ID,data});
  const mintData=Buffer.alloc(MintLayout.span);
  MintLayout.encode({mintAuthorityOption:1,mintAuthority:buyer.publicKey,supply:5_000_000n,decimals:6,isInitialized:true,
    freezeAuthorityOption:0,freezeAuthority:PublicKey.default},mintData); fixture(mint,mintData);
  function send(ixs,signers=[buyer],ok=true) {
    vm.expireBlockhash();
    const tx=new Transaction({feePayer:buyer.publicKey,recentBlockhash:vm.latestBlockhash()}).add(...ixs);
    tx.sign(...signers);
    const out=vm.sendTransaction(tx);
    assert.equal(out instanceof FailedTransactionMetadata,!ok,out.toString());
  }
  const balance=key=>AccountLayout.decode(Buffer.from(vm.getAccount(key).data)).amount;
  for(const [trip,expected] of [['TRK-081',1_000_000],['TRK-072',0]]) {
    const b=await booking(program,buyer.publicKey,carrier.publicKey,oracle,trip,arrival);
    if(!vm.getAccount(b.source)) {
      const data=Buffer.alloc(AccountLayout.span);
      AccountLayout.encode({mint,owner:b.buyer,amount:5_000_000n,delegateOption:0,delegate:PublicKey.default,state:1,
        isNativeOption:0,isNative:0n,delegatedAmount:0n,closeAuthorityOption:0,closeAuthority:PublicKey.default},data);
      fixture(b.source,data);
    }
    time(arrival-1);
    const before=balance(b.source);
    send(fundInstructions(b,rent(stateSize)));
    assert.equal(before-balance(b.source),1_000_000n); assert.equal(balance(b.vault),1_000_000n);
    send(fundInstructions(b,rent(stateSize)),[buyer],false);
    const env=dockEvidence(trip,b.carrier.toBase58(),keys.privateKey,dir,arrivedAt);
    const proof=checkEvidence(b,env,pub.toString('base64'));
    assert.deepEqual(Object.keys(env).sort(),['message','signature']);
    assert.equal(proof.message.length,87);
    const archive=JSON.parse(readFileSync(join(dir,'dock-v2-20261205-'+trip+'.json'),'utf8'));
    assert.equal(archive.readings.length,71);
    assert.equal(proof.message[50],archive.readings.filter(row=>row.temp<0 || row.temp>6).length);
    assert.deepEqual(proof.message.subarray(55),createHash('sha256').update(Buffer.from(archive.salt,'hex')).update(JSON.stringify(archive.readings)).digest());
    const first=vm.getAccount(b.destination)?balance(b.destination):0n;
    send(publishReportInstructions(b,proof,rent(reportSize)),[buyer],false); // Signed arrival, before the booked time.
    send(settleInstructions(b),[buyer],false); // No published report.
    time(arrival);
    for (const [offset,value] of [[49,70],[50,72],[53,61]]) {
      const invalid=Buffer.from(proof.message); invalid[offset]=value;
      send(publishReportInstructions(b,{message:invalid,signature:sign(null,invalid,keys.privateKey)},rent(reportSize)),[buyer],false);
      assert.equal(balance(b.vault),1_000_000n);
    }
    const bad=Buffer.from(proof.message);bad[50]^=1;
    send(publishReportInstructions(b,{...proof,message:bad},rent(reportSize)),[buyer],false);
    const other=generateKeyPairSync('ed25519');
    send(publishReportInstructions({...b,oracle:new PublicKey(other.publicKey.export({type:'spki',format:'der'}).subarray(-32))},
      {...proof,signature:sign(null,proof.message,other.privateKey)},rent(reportSize)),[buyer],false);
    let sends=0;
    const deps={account:async()=>vm.getAccount(b.state),reportAccount:async()=>vm.getAccount(b.report),
      rent:async()=>rent(stateSize),reportRent:async()=>rent(reportSize),
      send:async instructions=>{sends++;send(instructions);},evidence:async()=>proof};
    const unavailable={...deps,evidence:async()=>{throw Error('Pi offline');}};
    await assert.rejects(runDock(b,unavailable,true), /Pi offline/);
    assert.equal(balance(b.vault),1_000_000n);
    // Publication survives independently, with no payout yet. The Pi can now go offline.
    send(publishReportInstructions(b,proof,rent(reportSize)));
    assert.equal(balance(b.vault),1_000_000n);
    assert.equal(readReport(b,vm.getAccount(b.report)).fingerprint,proof.fingerprint);
    const overwrite=publishReportInstructions(b,proof,rent(reportSize)).slice(1);
    send(overwrite,[buyer],false);
    const fake=Keypair.generate().publicKey;
    vm.setAccount(fake,{...vm.getAccount(b.report)});
    send(settleInstructions({...b,report:fake}),[buyer],false);
    const stored=vm.getAccount(b.report);
    vm.setAccount(b.report,{...stored,owner:TOKEN_PROGRAM_ID});
    send(settleInstructions(b),[buyer],false);
    vm.setAccount(b.report,stored);
    const settled=await runDock(b,unavailable,true);
    assert.equal(settled.paidMicros,expected);
    await runDock(b,deps,true);
    assert.equal(sends,1,'a settled booking cannot send a second payout');
    assert.equal(balance(b.destination)-first,BigInt(expected));
    assert.equal(balance(b.vault),BigInt(1_000_000-expected));
    const state=readEscrow(b,vm.getAccount(b.state));
    assert.equal(state.status,expected===0?'review':'paid');
    assert.equal(state.fingerprint,proof.fingerprint);
    send(settleInstructions(b),[buyer],false);
    if(state.status==='review') {
      const resolution=resolveInstructions(b,50_000);
      resolution.at(-1).keys.find(m=>m.pubkey.equals(carrier.publicKey)).isSigner=false;
      send(resolution,[buyer],false); assert.equal(balance(b.vault),1_000_000n);
      send(resolveInstructions(b,50_000),[buyer,carrier]); assert.equal(balance(b.vault),0n);
      assert.equal(balance(b.destination)-first,50_000n);
      assert.equal(readEscrow(b,vm.getAccount(b.state)).fingerprint,proof.fingerprint);
    }
  }
  // A valid signature alone cannot turn an unexplained excursion into a payment.
  const secondBuyer=Keypair.generate();
  vm.airdrop(secondBuyer.publicKey,1_000_000_000n);
  const b=await booking(program,secondBuyer.publicKey,carrier.publicKey,oracle,'TRK-081',arrival);
  const first=await booking(program,buyer.publicKey,carrier.publicKey,oracle,'TRK-081',arrival);
  const template=AccountLayout.decode(Buffer.from(vm.getAccount(first.source).data));
  const data=Buffer.alloc(AccountLayout.span);
  AccountLayout.encode({...template,owner:b.buyer,amount:1_000_000n},data);
  fixture(b.source,data);
  const env=dockEvidence(b.trip,b.carrier.toBase58(),keys.privateKey,dir,arrivedAt);
  const message=Buffer.from(env.message,'base64');
  message[50]=1; // One excursion holds the entire booking.
  const proof=checkEvidence(b,{message:message.toString('base64'),
    signature:sign(null,message,keys.privateKey).toString('base64')},pub.toString('base64'));
  let transactions=0;
  const deps={account:async()=>vm.getAccount(b.state),reportAccount:async()=>vm.getAccount(b.report),
    rent:async()=>rent(stateSize),reportRent:async()=>rent(reportSize),
    send:async ixs=>{transactions++;send(ixs,[buyer,secondBuyer]);},
    evidence:async()=>proof};
  assert.equal((await runDock(b,deps,false)).status,'unfunded');
  assert.equal(transactions,0);
  assert.equal((await runDock(b,deps,true)).status,'review');
  assert.equal(transactions,3,'funding, report publication, then settlement from the report account');
  assert.equal(readEscrow(b,vm.getAccount(b.state)).status,'review');
  assert.equal(balance(b.vault),1_000_000n);
});
