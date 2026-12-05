import { validAgreementAction, verifiedAgreement } from '../carrier/agreement.mjs';
import { piOrigin } from '../lib/pi-origin.mjs';

export default async function agreement(req,res) {
  res.setHeader('Cache-Control','no-store');
  const post=req.method==='POST';
  if (!post && req.method!=='GET') {
    res.setHeader('Allow','GET, POST'); return res.status(405).json({message:'Use GET or POST.'});
  }
  if (Object.keys(req.query||{}).length) return res.status(400).json({message:'Unexpected agreement parameters.'});
  let command;
  if (post) {
    const scheme=req.headers['x-forwarded-proto'] || (req.socket?.encrypted?'https':'http');
    if (req.headers.origin && req.headers.origin!==scheme+'://'+req.headers.host) return res.status(403).json({message:'Open the agreement in the buyer or seller workspace.'});
    if (req.headers['content-type']?.split(';')[0]!=='application/json') return res.status(415).json({message:'Expected a JSON agreement.'});
    try {command=typeof req.body==='string'?JSON.parse(req.body):req.body;} catch {command=null;}
    if (!validAgreementAction(command)) return res.status(400).json({message:'Unknown agreement or scenario.'});
  }
  try {
    const token=process.env.STRAWBERRY_TOKEN;
    if (!token || token.length<32) throw Error('Missing Pi credentials.');
    const response=await fetch(piOrigin()+'/v1/fleet/agreement',{method:req.method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:post?JSON.stringify(command):undefined,redirect:'error',signal:AbortSignal.timeout(8000)});
    if (response.status===409) return res.status(409).json({message:'This agreement changed. Refresh to see the current agreement.'});
    if (!response.ok) throw Error();
    const snapshot=verifiedAgreement(await response.json(),process.env.STRAWBERRY_PUBLIC_KEY);
    if (post && (snapshot.agreement?.id!==command.id || (command.action==='create' && snapshot.agreement.tripId!==command.tripId) ||
        (command.action==='fund' && snapshot.agreement.status==='proposed'))) throw Error();
    return res.status(200).json(snapshot);
  } catch { return res.status(503).json({message:'The Pi agreement could not be verified. Recheck this agreement before retrying.'}); }
}
