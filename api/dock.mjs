import {createPrivateKey,createPublicKey} from 'node:crypto';
import {Connection,Keypair,PublicKey} from '@solana/web3.js';
import {dockTrips,arrivedAt} from '../carrier/dock.mjs';
import {piCarrierWallet} from '../lib/payments.mjs';
import {piOrigin} from '../lib/pi-origin.mjs';
import {booking,checkEvidence,fundInstructions,publishReportInstructions,readReport,readEscrow,reportSize,settleInstructions,stateSize,submitDockTransaction} from '../lib/dock-escrow.mjs';

export async function runDock(b,{account,reportAccount,rent,reportRent,send,evidence}, fund) {
  let state=readEscrow(b,await account());
  if (fund && state.status==='unfunded') {
    try { await send(fundInstructions(b,await rent())); }
    catch (error) { if (!await account()) throw error; } // A concurrent click may already have funded this booking.
    state=readEscrow(b,await account());
  }
  if (fund && state.status==='funded') {
    let proof=readReport(b,await reportAccount());
    if (!proof) {
      const signed=await evidence();
      try {await send(publishReportInstructions(b,signed,await reportRent()));}
      catch (error) {if (!readReport(b,await reportAccount())) throw error;}
      proof=readReport(b,await reportAccount());
      if (!proof) throw Error('Report publication not confirmed');
    }
    try {await send(settleInstructions(b));}
    catch (error) { if (readEscrow(b,await account()).status==='funded') throw error; }
    state=readEscrow(b,await account());
    if (state.status!=='resolved' && state.fingerprint!==proof.fingerprint) throw Error('Fingerprint mismatch');
  }
  const published=readReport(b,await reportAccount());
  if (published && state.fingerprint && published.fingerprint!==state.fingerprint) throw Error('Fingerprint mismatch');
  return {...state,reportPublished:!!published};
}

export default async function dock(req,res) {
  res.setHeader('Cache-Control','no-store');
  const post=req.method==='POST';
  if (!post && req.method!=='GET') {res.setHeader('Allow','GET, POST');return res.status(405).json({message:'Use GET or POST.'});}
  let input=req.query;
  const download = !post && input?.evidence==='signed';
  if (download && Object.keys(input).length===2) input={tripId:input.tripId};
  if (post) {
    const scheme=req.headers['x-forwarded-proto'] || (req.socket?.encrypted?'https':'http');
    if (req.headers.origin && req.headers.origin!==scheme+'://'+req.headers.host) return res.status(403).json({message:'Use the dock dashboard.'});
    if (req.headers['content-type']?.split(';')[0]!=='application/json' || Object.keys(req.query||{}).length) return res.status(400).json({message:'Expected a JSON booking.'});
    try {input=typeof req.body==='string'?JSON.parse(req.body):req.body;} catch {input=null;}
  }
  if (!input || Object.keys(input).length!==1 || !dockTrips.includes(input.tripId)) return res.status(400).json({message:'Unknown dock booking.'});
  if (!process.env.DOCK_PROGRAM_ID || !process.env.DOCK_BUYER_SIGNING_KEY) return res.status(503).json({message:'Devnet escrow is awaiting program and wallet configuration.'});
  try {
    const pin=process.env.STRAWBERRY_PUBLIC_KEY;
    const oracleKey=createPublicKey({key:Buffer.from(pin,'base64'),format:'der',type:'spki'});
    if (oracleKey.asymmetricKeyType!=='ed25519') throw Error('Invalid oracle');
    const privateKey=createPrivateKey({key:Buffer.from(process.env.DOCK_BUYER_SIGNING_KEY,'base64'),format:'der',type:'pkcs8'});
    if (privateKey.asymmetricKeyType!=='ed25519') throw Error('Invalid escrow signer');
    const buyer=Keypair.fromSeed(Buffer.from(privateKey.export({format:'jwk'}).d,'base64url'));
    const conn=new Connection('https://api.devnet.solana.com','confirmed');
    const b=await booking(new PublicKey(process.env.DOCK_PROGRAM_ID),buyer.publicKey,new PublicKey(piCarrierWallet()),
      new PublicKey(oracleKey.export({format:'der',type:'spki'}).subarray(-32)),input.tripId,arrivedAt/1000);
    const links={escrow:b.state.toBase58(),vault:b.vault.toBase58(),report:b.report.toBase58(),trip:input.tripId};
    const status=()=>conn.getAccountInfo(b.state,'confirmed');
    const reportAccount=()=>conn.getAccountInfo(b.report,'confirmed');
    const program=await conn.getAccountInfo(b.program);
    if (!program?.executable) return res.status(503).json({message:'The configured escrow program is unavailable on devnet.'});
    async function evidence() {
      const r=await fetch(piOrigin()+'/v1/fleet/dock/'+input.tripId,{headers:{Authorization:'Bearer '+process.env.STRAWBERRY_TOKEN},
        redirect:'error',signal:AbortSignal.timeout(8000)});
      if (!r.ok) throw Error('Pi evidence unavailable');
      return checkEvidence(b,await r.json(),pin);
    }
    if (download) {
      const current=readEscrow(b,await status());
      if (!current.fingerprint) return res.status(409).json({message:'No evidence has settled this booking.'});
      const proof=readReport(b,await reportAccount());
      if (!proof) return res.status(409).json({message:'No on-chain report is available for this booking.'});
      if (proof.fingerprint!==current.fingerprint) throw Error('Stored evidence differs');
      res.setHeader('Content-Disposition','attachment; filename="'+input.tripId+'-dock-evidence.json"');
      return res.status(200).json({...links,source:'on-chain-report',fingerprint:proof.fingerprint,piKey:pin,
        message:proof.message.toString('base64'),signature:proof.signature.toString('base64')});
    }
    const deps={account:status,reportAccount,rent:()=>conn.getMinimumBalanceForRentExemption(stateSize),
      reportRent:()=>conn.getMinimumBalanceForRentExemption(reportSize),
      send:instructions=>submitDockTransaction(conn,buyer,instructions),evidence};
    try { return res.status(200).json({...links,...await runDock(b,deps,post)}); }
    catch {
      const current=readEscrow(b,await status());
      const reportPublished=!!readReport(b,await reportAccount());
      return res.status(503).json({...links,...current,reportPublished,message:current.status==='funded'?
        (reportPublished?'The arrival report is on-chain. Resume this booking to settle from it.':
        'The 1.00 devnet USDC is in escrow. Resume this booking to publish the arrival report and settle it.'):
        'Could not confirm settlement. Recheck this booking before retrying.'});
    }
  } catch {return res.status(503).json({message:'Could not verify the escrow on devnet.'});}
}
