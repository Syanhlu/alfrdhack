import { randomUUID } from 'node:crypto';
import { verifyCarrierResponse } from '../carrier/protocol.mjs';
import { getReceipt, payer, piCarrierWallet, piJourneyId, price } from '../lib/payments.mjs';
import { chainProof } from '../lib/chain-proof.mjs';

const labels = {
  received: 'Pi accepted this fleet request.',
  'sensors-read': 'Pi sampled the local simulated sensors.',
  'response-ready': 'Pi prepared the signed response.',
};
function piOrigin() {
  const url = new URL(process.env.STRAWBERRY_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('Invalid carrier endpoint.');
  return url.origin;
}
async function sendToPi(origin, path, body, token) {
  const r = await fetch(origin + '/v1/fleet/' + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8500),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw Error('Carrier returned ' + r.status);
  return r.json();
}
export function summarizeReadings(rows) {
  return rows.map(s => s.tripId + ' ' + s.temp.toFixed(1) + '°C, door ' + s.door
    + (s.temp > 6 ? ', above demo limit' : s.temp < 0 ? ', below demo limit' : ', within demo range')).join(' · ');
}

export default async function liveFleet(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  let recipient;
  try { recipient = piCarrierWallet(); }
  catch { return res.status(503).json({message:'The live carrier wallet is not configured.'}); }
  if (req.method === 'GET') return res.status(200).json({payer, recipient, price, network:'devnet'});
  if (req.method !== 'POST') {
    res.setHeader('Allow','GET, POST');
    return res.status(405).json({message:'Use POST to request fleet readings.'});
  }
  const scheme = req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http');
  if (req.headers.origin && req.headers.origin !== scheme + '://' + req.headers.host) return res.status(403).json({message:'Use the receiving desk to request the fleet.'});
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return res.status(415).json({message:'Use application/json.'});
  let input;
  try { input = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { /* invalid JSON */ }
  if (!input || Object.keys(input).length !== 1 || !['fleet','journey'].includes(input.view) || Object.keys(req.query || {}).length) {
    return res.status(400).json({message:'Choose the fleet or journey view.'});
  }
  let origin;
  const token = process.env.STRAWBERRY_TOKEN, pin = process.env.STRAWBERRY_PUBLIC_KEY;
  try {
    origin = piOrigin();
    if (!token || token.length < 32 || !pin) throw Error();
  } catch { return res.status(503).json({message:'The Pi connection is not configured.'}); }

  if (input.view === 'journey') {
    try {
      const receipt = await getReceipt(piJourneyId);
      if (receipt.status !== 'confirmed' || receipt.recipient !== recipient) {
        return res.status(receipt.status === 'pending' ? 409 : 402).json({message:receipt.status === 'pending' ? 'Payment is pending. Check the original receipt.' : 'Review the live TRK-072 journey pass first.'});
      }
      const proof = await chainProof(receipt.signature, piJourneyId);
      if (proof.status !== 'finalized') return res.status(409).json({message:'Payment is awaiting finality. Check the original receipt.'});
    } catch { return res.status(503).json({message:'The live pass could not be verified. Check the original receipt.'}); }
  }

  const requestId = randomUUID(), requestedAt = new Date().toISOString();
  const request = {requestId, requestedAt, view:input.view, tripIds:input.view === 'fleet' ? ['TRK-071','TRK-072'] : ['TRK-072']};
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Accel-Buffering','no');
  res.flushHeaders?.();
  const frame = data => res.write(JSON.stringify({requestId, ...data}) + '\n');
  const step = (name, detail, at = new Date().toISOString()) => frame({type:'step',step:name,at,detail});
  let failure = 'The strawberry server could not return a reading. Try a fresh request.';
  try {
    step('fleet-selected',request.tripIds.join(' · '),requestedAt);
    step('sent','Agent requested the ' + input.view + ' readings from the strawberry server.');
    const envelope = await sendToPi(origin, 'read', request, token);
    failure = 'The Pi response failed verification. No readings were logged.';
    const payload = verifyCarrierResponse(envelope,request,pin);
    if (payload.settlementWallet !== recipient) throw Error('Different carrier.');
    for (const event of payload.events) step(event.step,labels[event.step],event.at);
    const summary = summarizeReadings(payload.readings);
    step('verified','Agent checked the Pi signature, wallet, request ID and readings.');
    failure = 'The Pi could not confirm the agent log. This loop is unconfirmed.';
    const ack = await sendToPi(origin,'log',{requestId,signature:envelope.signature,summary},token);
    if (ack?.requestId !== requestId || !Number.isFinite(Date.parse(ack.loggedAt))) throw Error('Invalid log receipt.');
    step('logged','Agent summary saved on the Pi.',ack.loggedAt);
    frame({type:'complete',source:payload.source,simulated:payload.simulated,verified:true,settlementWallet:recipient,
      readings:payload.readings,...(payload.history ? {history:payload.history,historyMode:payload.historyMode} : {}),loggedAt:ack.loggedAt,summary});
  } catch { frame({type:'error',message:failure,at:new Date().toISOString()}); }
  finally { res.end(); }
}
