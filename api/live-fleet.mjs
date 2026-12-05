import { randomUUID } from 'node:crypto';
import { verifyCarrierResponse } from '../carrier/protocol.mjs';
import { getReceipt, payer, piCarrierWallet, piJourneyId, price } from '../lib/payments.mjs';
import { chainProof } from '../lib/chain-proof.mjs';
import { readPiStream, matchesSignedProgress } from '../lib/pi-stream.mjs';
import { fleetRoutes } from '../public/fleet-routes.mjs';

const elapsed = start => Math.round(performance.now() - start);
function piOrigin() {
  const url = new URL(process.env.STRAWBERRY_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('Invalid carrier endpoint.');
  return url.origin;
}
async function sendToPi(origin, path, body, token) {
  const r = await fetch(origin + '/v1/fleet/' + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw Error('Carrier returned ' + r.status);
  return r;
}
export function summarizeReadings(rows) {
  if (rows.length > 2) {
    const outside = rows.filter(row => row.temp > 6 || row.temp < 0);
    const examples = outside.slice(0, 5).map(row => row.tripId + ' ' + row.temp.toFixed(1) + '°C, door ' + row.door);
    return rows.length + ' trucks checked. ' + outside.length + ' outside the demo range (0–6°C).'
      + (examples.length ? ' Flagged: ' + examples.join(' · ') + (outside.length > examples.length ? ' …' : '') : '');
  }
  return rows.map(s => s.tripId + ' ' + s.temp.toFixed(1) + '°C, door ' + s.door
    + (s.temp > 6 ? ', above demo limit' : s.temp < 0 ? ', below demo limit' : ', within demo range')).join(' · ');
}

export default async function liveFleet(req, res) {
  const gatewayStart = performance.now();
  res.setHeader('Cache-Control', 'no-store, no-transform');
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

  let accessReference, accessDurationMs;
  if (input.view === 'journey') {
    const accessStart = performance.now();
    try {
      const receipt = await getReceipt(piJourneyId);
      if (receipt.status !== 'confirmed' || receipt.recipient !== recipient) {
        return res.status(receipt.status === 'pending' ? 409 : 402).json({message:receipt.status === 'pending' ? 'Payment is pending. Check the original receipt.' : 'Review the live TRK-072 journey pass first.'});
      }
      const proof = await chainProof(receipt.signature, piJourneyId);
      if (proof.status !== 'finalized') return res.status(409).json({message:'Payment is awaiting finality. Check the original receipt.'});
      accessReference = receipt.memo;
      accessDurationMs = elapsed(accessStart);
    } catch { return res.status(503).json({message:'The live pass could not be verified. Check the original receipt.'}); }
  }

  const selectStart = performance.now();
  const requestId = randomUUID(), requestedAt = new Date().toISOString();
  const accept = req.headers.accept || '';
  const traceVersion = req.headers['x-trace-version'] || /\bversion=(\d+)/i.exec(accept)?.[1];
  const detailed = accept !== 'application/x-ndjson' || traceVersion === '2' || traceVersion === '3';
  const positions = traceVersion === '3' || (!traceVersion && detailed);
  const tripIds = input.view === 'journey' ? ['TRK-072'] : positions ? fleetRoutes.map(route => route.id) : ['TRK-071','TRK-072'];
  const message = input.view === 'fleet'
    ? (positions ? 'Read trailer temperature, door state and simulated GPS position for all ' + tripIds.length + ' UK trucks.'
      : 'Read the latest trailer temperature and door state for TRK-071 and TRK-072.')
    : 'Read TRK-072 temperature, door state' + (positions ? ', simulated GPS position' : '') + ' and 40 seconds of simulated history. Pass reference: ' + accessReference;
  const request = {requestId, requestedAt, view:input.view, tripIds, message};
  if (positions) request.positions = true;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Accel-Buffering','no');
  res.flushHeaders?.();
  const frame = data => res.write(JSON.stringify({requestId, ...data}) + '\n');
  const step = (name, detail, at, durationMs, fields = {}) => frame({type:'step',step:name,at,durationMs,detail,...fields});
  let failure = 'The strawberry server could not return a reading. Try a fresh request.';
  try {
    step('fleet-selected',tripIds.length > 2 ? tripIds.length+' UK trucks · '+tripIds[0]+' to '+tripIds.at(-1) : tripIds.join(' · '),requestedAt,elapsed(selectStart),{accessReference,accessDurationMs});
    const dispatch = performance.now();
    step('sent','Agent dispatched the sensor request.',new Date().toISOString(),0,{message});
    const response = await sendToPi(origin, 'read-stream', request, token);
    let lastSensorReply = dispatch;
    const {envelope, progress} = await readPiStream(response,request,event => {
      if (event.type === 'received') {
        step('received','Pi accepted the sensor request.',event.at,event.durationMs,{transitMs:elapsed(dispatch)});
        return;
      }
      const start = event.type === 'sensor-start';
      if (!start) lastSensorReply = performance.now();
      if (detailed) {
        const {tripId,sensorId,message} = event;
        step(start ? 'sensor-request' : 'sensor-reply', start ? 'Pi polled the simulated sensor.' : 'Sensor replied to the Pi.',
          event.at,start ? 0 : event.durationMs,{tripId,sensorId,message});
      }
    });
    const returnMs = elapsed(lastSensorReply);
    const verifyStart = performance.now();
    failure = 'The Pi response failed verification. No readings were logged.';
    const payload = verifyCarrierResponse(envelope,request,pin);
    if (payload.settlementWallet !== recipient || !matchesSignedProgress(payload,progress)) throw Error('Different carrier or trace.');
    const summary = summarizeReadings(payload.readings);
    const verifyMs = elapsed(verifyStart);
    step('sensors-read','All requested sensors answered.',payload.events[1].at,payload.events[1].durationMs);
    step('response-ready','Signed envelope arrived. Timed from the last sensor update at the gateway.',payload.events[2].at,returnMs);
    step('verified','Agent verified the Pi signature, request, sensor timings and readings.',new Date().toISOString(),verifyMs);
    const logStart = performance.now();
    failure = 'The Pi could not confirm the agent log. This loop is unconfirmed.';
    const ack = await (await sendToPi(origin,'log',{requestId,signature:envelope.signature,summary},token)).json();
    if (ack?.requestId !== requestId || !Number.isFinite(Date.parse(ack.loggedAt))) throw Error('Invalid log receipt.');
    step('logged','Pi saved the agent summary to disk and acknowledged it.',ack.loggedAt,elapsed(logStart),{message:summary});
    frame({type:'complete',source:payload.source,simulated:payload.simulated,verified:true,settlementWallet:recipient,
      readings:payload.readings,...(payload.history ? {history:payload.history,historyMode:payload.historyMode} : {}),loggedAt:ack.loggedAt,summary,gatewayDurationMs:elapsed(gatewayStart)});
  } catch { frame({type:'error',message:failure,at:new Date().toISOString()}); }
  finally { res.end(); }
}
