import { createServer } from 'node:http';
import { createHash, createPrivateKey, createPublicKey, randomInt, sign, timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { maxRequestAgeMs, sensorIdFor, sensorMessageFor, validRequest, validWalletAddress, verifyCarrierResponse } from './protocol.mjs';
import { arrivedAt, dockEvidence, dockTrips } from './dock.mjs';
import { openAgreements, openPresenterDemos, validDemoId } from './agreement.mjs';
import { openFleetHistory } from './history.mjs';
import { openAgentLog } from './log.mjs';
import { readSensor } from './sensor.mjs';
import { memoSigner } from './memo-chain.mjs';
import { openMemoDesk } from './memo-exchange.mjs';

const maxBytes = 2048;
const digest = text => createHash('sha256').update(text).digest();
const reply = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

export function createCarrierServer({ token, signingKey, settlementWallet, stateDir, memoKeys, history, sensor = readSensor, clock = Date.now, waitForSensor = tripId => sleep(tripId === 'TRK-071' ? randomInt(350, 651) : randomInt(550, 901)) }) {
  if (typeof token !== 'string' || token.length < 32) throw Error('STRAWBERRY_TOKEN must contain at least 32 characters');
  if (!validWalletAddress(settlementWallet)) throw Error('Expected a Solana PI_CARRIER_WALLET');
  const log = openAgentLog(stateDir, clock);
  const privateKey = createPrivateKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'pkcs8' });
  if (privateKey.asymmetricKeyType !== 'ed25519') throw Error('Expected an Ed25519 STRAWBERRY_SIGNING_KEY');
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  const bearer = digest('Bearer ' + token);
  const recent = new Map();
  const time = () => new Date(clock()).toISOString();

  async function acquire(entry, received, arrivalTick, publish) {
    const {requestId, requestedAt, view, tripIds, message, positions} = entry.request;
    const elapsed = from => Math.round(performance.now() - from);
    const event = (step, at, from) => message ? {step, at, durationMs:elapsed(from)} : {step, at};
    const events = [event('received', received, arrivalTick)];
    publish({type:'received', requestId, at:received, durationMs:events[0].durationMs});
    const readings = [], sensorCalls = [];
    const polling = performance.now();
    async function poll(tripId, index) {
      const sensorId = sensorIdFor(tripId), startedAt = time(), started = performance.now();
      const sensorMessage = sensorMessageFor(entry.request,tripId);
      const requestFields = {requestId, tripId, sensorId, message:sensorMessage};
      publish({type:'sensor-start', ...requestFields, at:startedAt});
      await waitForSensor(tripId);
      readings[index] = sensor(tripId, clock(), positions);
      const finishedAt = time(), durationMs = elapsed(started);
      sensorCalls[index] = {tripId, sensorId, message:sensorMessage, startedAt, finishedAt, durationMs};
      publish({type:'sensor-read', ...requestFields, at:finishedAt, durationMs});
    }
    // Earlier two-truck clients expect serial progress. A fleet sweep polls ten radios at a time.
    const batchSize = tripIds.length > 2 ? 10 : 1;
    for (let offset = 0; offset < tripIds.length; offset += batchSize) {
      const batch = tripIds.slice(offset, offset + batchSize);
      const results = await Promise.allSettled(batch.map((id, i) => poll(id, offset + i)));
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    }
    events.push(event('sensors-read', time(), polling));
    const prepare = performance.now();
    const payload = {v:1, source:'strawberry-pi', simulated:true, settlementWallet, view, requestId, requestedAt, tripIds, events, readings};
    if (message) Object.assign(payload, {message, sensorCalls});
    if (positions) payload.positions = true;
    if (view === 'journey') {
      const current = readings[0], sampled = Date.parse(current.at);
      const history = [40,30,20,10].map(seconds => sensor(current.tripId, sampled - seconds * 1000, positions));
      history.push(current);
      Object.assign(payload,{historyMode:'simulated-reconstruction',history});
    }
    events.push(event('response-ready', time(), prepare));
    const signature = sign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString('base64');
    entry.payload = payload;
    entry.envelope = {payload, signature, publicKey};
    return entry.envelope;
  }

  const memos = memoKeys && openMemoDesk({stateDir,agent:memoSigner(memoKeys.agent),carrier:memoSigner(memoKeys.carrier),
    async readFleet(request) {
      if (!validRequest(request,clock())) throw Error('The confirmed sensor request expired before polling.');
      const envelope = await acquire({request},time(),performance.now(),()=>{});
      return verifyCarrierResponse(envelope,request,publicKey,clock()).readings;
    }});
  const agreementOptions={directory:stateDir,clock,sensor,
    getEvidence:tripId=>dockEvidence(tripId,settlementWallet,privateKey,stateDir,clock()),
    async runVm({id,tripId},evidence) {
      const {runAgreementVm}=await import('./agreement-vm.mjs');
      return runAgreementVm({id,tripId,arrivalMs:arrivedAt,carrierAddress:settlementWallet,piPublicKey:publicKey,evidence});
    }};
  const agreements=openAgreements(agreementOptions);
  const demos=openPresenterDemos(agreementOptions);
  const signedAgreement=(payload=agreements.snapshot())=>{
    return {payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64')};
  };
  const server=createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
    if (req.url === '/v1/fleet/history' && req.method === 'GET') {
      if (!timingSafeEqual(bearer,digest(req.headers.authorization || ''))) return reply(res,401,{message:'Unauthorised.'});
      if (!history) return reply(res,503,{message:'Fleet history unavailable.'});
      const payload=history.read();
      return reply(res,200,{payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64')});
    }
    if (req.url === '/health' && req.method === 'GET') return reply(res, 200, { service: 'strawberry-pi', status: 'ok' });
    const stream = req.url === '/v1/fleet/read-stream';
    const demoPrefix='/v1/fleet/agreement/demo/';
    const demoId=req.url.startsWith(demoPrefix) && req.url.slice(demoPrefix.length);
    const agreementRoute=req.url==='/v1/fleet/agreement' || validDemoId(demoId);
    const memoRoute = req.url === '/v1/fleet/memos';
    const dockTrip = dockTrips.find(id => req.url === '/v1/fleet/dock/' + id);
    if (dockTrip) {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return reply(res,405,{message:'Use GET.'}); }
      if (!timingSafeEqual(bearer, digest(req.headers.authorization || ''))) return reply(res,401,{message:'Unauthorised.'});
      try { return reply(res,200,dockEvidence(dockTrip,settlementWallet,privateKey,stateDir,clock())); }
      catch { return reply(res,503,{message:'Signed arrival evidence is unavailable.'}); }
    }
    if (!stream && !memoRoute && !agreementRoute && !['/v1/fleet/read','/v1/fleet/log'].includes(req.url)) return reply(res, 404, { message: 'Unknown route.' });
    if (req.method !== 'POST' && !((memoRoute || agreementRoute) && req.method === 'GET')) { res.setHeader('Allow', (memoRoute || agreementRoute)?'GET, POST':'POST'); return reply(res, 405, { message: 'Unsupported method.' }); }
    if (!timingSafeEqual(bearer, digest(req.headers.authorization || ''))) return reply(res, 401, { message: 'Unauthorised.' });
    if (agreementRoute && req.method==='GET') {
      try {
        const state=demoId?await demos.read(demoId):agreements.snapshot();
        return state?reply(res,200,signedAgreement(state)):reply(res,404,{message:'Replay not found.'});
      } catch {return reply(res,503,{message:'Agreement unavailable.'});}
    }
    if (memoRoute && !memos) return reply(res,503,{message:'The devnet message wallets are unavailable.'});
    if (memoRoute && req.method === 'GET') return reply(res,200,memos.snapshot());
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(res, 415, { message: 'Use application/json.' });

    const arrivalTick = performance.now();
    let request;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBytes) return reply(res, 413, { message: 'Request too large.' });
        chunks.push(chunk);
      }
      request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { return reply(res, 400, { message: 'Invalid JSON.' }); }

    if (agreementRoute) {
      try {
        if(demoId) {
          if(request?.action!=='start' || Object.keys(request).length!==1) return reply(res,400,{message:'Use the preset replay.'});
          const status=await demos.start(demoId);
          return reply(res,status,status===200?signedAgreement(await demos.read(demoId)):{message:'Replay unavailable.'});
        }
        const status=await agreements.apply(request);
        return reply(res,status,status===200?signedAgreement():{message:'Invalid or stale agreement.'});
      } catch {return reply(res,503,{message:'Agreement unavailable.'});}
    }
    if (memoRoute) {
      if (request?.action!=='publish' || Object.keys(request).length!==1) return reply(res,400,{message:'Expected a fleet memo request.'});
      try {return reply(res,202,memos.start());}
      catch {return reply(res,503,{message:'The memo exchange could not start.'});}
    }
    if (req.url === '/v1/fleet/log') {
      const { status, data } = log.record(request, recent);
      return reply(res, status, data);
    }
    const now = clock();
    if (!validRequest(request, now) || (stream && !request.message)) return reply(res, 400, { message: 'Invalid or expired fleet request.' });
    const {requestId, requestedAt, tripIds, view, message} = request;
    for (const [id, row] of recent) if (row.expires < now) recent.delete(id);
    let entry = recent.get(requestId);
    if (entry) {
      const prior = entry.request;
      if (prior.requestedAt !== requestedAt || prior.view !== view || prior.message !== message || prior.positions !== request.positions || JSON.stringify(prior.tripIds) !== JSON.stringify(tripIds)) {
        return reply(res, 409, {message:'Request ID already belongs to another request.'});
      }
    } else {
      if (log.alreadyLogged(requestId)) return reply(res, 409, {message:'Completed request. Issue a fresh request ID.'});
      if (recent.size >= 1024) return reply(res, 429, {message:'Too many recent requests.'});
      entry = {request, expires:Date.parse(requestedAt) + maxRequestAgeMs, frames:[]};
      recent.set(requestId, entry);
    }
    function write(frame) {
      if (stream && !res.destroyed) res.write(JSON.stringify(frame) + '\n');
    }
    if (stream) res.writeHead(200, {'Content-Type':'application/x-ndjson; charset=utf-8', 'Cache-Control':'no-store', 'X-Accel-Buffering':'no'});
    try {
      if (!entry.task) {
        entry.task = acquire(entry, time(), arrivalTick, frame => {
          if (message) entry.frames.push(frame);
          write(frame);
        });
      } else {
        // Joining requests replay the original events and never start a second poll.
        await entry.task;
        if (stream) for (const frame of entry.frames) write(frame);
      }
      const envelope = await entry.task;
      if (!stream) return reply(res, 200, envelope);
      write({type:'envelope', requestId, envelope});
    } catch {
      recent.delete(requestId);
      if (!stream) return reply(res, 503, {message:'Sensor read or signature unavailable.'});
      write({type:'error', requestId, message:'Sensor read or signature unavailable.'});
    }
    res.end();
  });
  server.once('close',()=>{agreements.close();demos.close();});
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.STRAWBERRY_PORT || 18765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid STRAWBERRY_PORT');
  const server = createCarrierServer({ history: openFleetHistory(), token: process.env.STRAWBERRY_TOKEN, signingKey: process.env.STRAWBERRY_SIGNING_KEY,
    settlementWallet: process.env.PI_CARRIER_WALLET, stateDir: process.env.STATE_DIRECTORY || '/var/lib/cold-relay-strawberry',
    memoKeys:process.env.MEMO_AGENT_SIGNING_KEY && process.env.MEMO_CARRIER_SIGNING_KEY ?
      {agent:process.env.MEMO_AGENT_SIGNING_KEY,carrier:process.env.MEMO_CARRIER_SIGNING_KEY} : undefined });
  server.listen(port, '127.0.0.1', () => console.log('Strawberry carrier listening on 127.0.0.1:' + port));
}
