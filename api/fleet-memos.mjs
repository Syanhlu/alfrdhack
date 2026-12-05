import { fetchFleetMemos } from '../lib/pi-origin.mjs';

export default async function fleetMemos(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method!=='GET' && req.method!=='POST') {
    res.setHeader('Allow','GET, POST');
    return res.status(405).json({message:'Use GET to view the exchange or POST to publish it.'});
  }
  if (Object.keys(req.query || {}).length) return res.status(400).json({message:'Unexpected exchange parameters.'});
  if (req.method==='POST') {
    const scheme=req.headers['x-forwarded-proto'] || (req.socket?.encrypted?'https':'http');
    if (req.headers.origin && req.headers.origin!==scheme+'://'+req.headers.host) return res.status(403).json({message:'Start the exchange from the fleet dashboard.'});
    if (req.headers['content-type']?.split(';')[0].trim()!=='application/json') return res.status(415).json({message:'Expected application/json.'});
    let input=req.body;
    try {if(typeof input==='string')input=JSON.parse(input);}catch{input=null;}
    if(input?.action!=='publish' || Object.keys(input).length!==1) return res.status(400).json({message:'Choose the fleet exchange to publish.'});
  }
  try {
    const response=await fetchFleetMemos(req.method);
    return res.status(response.status).json(await response.json());
  } catch {return res.status(503).json({message:'The Pi memo service is unavailable. Check its status again.'});}
}
