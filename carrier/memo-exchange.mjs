import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { parseTruckRequest, truckRequest } from './protocol.mjs';
import { fleetRoutes } from '../public/fleet-routes.mjs';
import { decodeFleetMemos, encodeFleetMemos } from '../public/fleet-memo-codec.mjs';
import { prepareMemoBatch, publishMemoBatch } from './memo-chain.mjs';

const cooldown = 90_000;
const privacy = 'commitment-v2';
const legacy = 'commitment-v1';
function fingerprint(job) {
  const {id,salt,readings} = job;
  // Keep the random salt on the Pi so a public observer cannot guess individual readings.
  const hash = createHash('sha256').update(JSON.stringify([job.privacy,id,salt,readings]));
  if (job.privacy === legacy) return 'c203' + id.replaceAll('-','') + hash.digest('hex');
  return JSON.stringify({request:job.request.parts[0].signature,proof:hash.digest('base64url')});
}
export function openMemoDesk({stateDir, agent, carrier, readFleet, prepare=(signer,to,memos,amount)=>prepareMemoBatch(signer,to,memos,undefined,amount), publish=publishMemoBatch, backoff=delay}) {
  if (agent.address === carrier.address) throw Error('Message wallets must be distinct.');
  const wallets = {agent:agent.address, carrier:carrier.address};
  const file = join(stateDir, 'memo-exchange.json');
  let job, working = false;
  try { job = JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const stamp = () => new Date().toISOString();
  function save() {
    job.updatedAt = stamp();
    writeFileSync(file+'.tmp',JSON.stringify(job),{mode:0o600,flush:true});
    renameSync(file+'.tmp',file);
  }
  function snapshot() {
    if (!job) return {network:'devnet',wallets,exchange:null};
    const {id,status,createdAt,updatedAt,error,readings} = job;
    const leg = name => ({parts:job[name].parts});
    const committed = job.privacy === privacy || job.privacy === legacy;
    const verified = committed && status === 'confirmed' && Array.isArray(readings) &&
      job.reply.parts[0]?.memo === fingerprint(job);
    return {network:'devnet',wallets:job.wallets,nextAllowedAt:new Date(Date.parse(createdAt)+cooldown).toISOString(),
      exchange:{id,status,createdAt,updatedAt,request:leg('request'),reply:leg('reply'),error,
        ...(committed ? {privacy:job.privacy,fingerprintVerified:verified} : {}),
        ...(readings && (!committed || verified) ? {readings,readingCount:readings.length} : {})}};
  }
  async function deliver(name, signer, to) {
    const leg = job[name];
    const amount = job.privacy === privacy ? 1 : 0;
    if (!leg.records) {
      leg.records = await prepare(signer,to,leg.parts.map(p=>p.memo),amount);
      save(); // A restart may only resend these exact signed transactions.
    }
    if (!leg.parts.every(part=>part.status==='confirmed')) {
      for (let attempt=0; ; attempt++) {
        try {
          await publish(leg.records, event=>{
            const {index,status,signature,slot,feeLamports,transferLamports,memo} = event;
            const part = leg.parts[index];
            if (!part || signature !== leg.records[index].signature || (status === 'confirmed' && (memo !== part.memo || transferLamports !== amount))) {
              throw Error('Chain receipt does not match the prepared memo.');
            }
            if (part.status === 'confirmed') return;
            Object.assign(part,{status,signature,updatedAt:stamp()});
            if (status === 'confirmed') Object.assign(part,{memo,slot,feeLamports,transferLamports});
            save();
          });
          break;
        } catch (error) {
          if (attempt >= 2) throw error;
          await backoff(2000*(attempt+1));
        }
      }
    }
    if (!leg.parts.length || !leg.parts.every(p=>p.status==='confirmed')) throw Error('Missing confirmed memo.');
    if (name === 'reply') {
      const expected = fingerprint(job);
      if (leg.parts.length !== 1 || leg.parts[0].memo !== expected) throw Error('Carrier receipt does not match the private readings.');
      return;
    }
    if (job.privacy === privacy) {
      if (leg.parts.length !== 1) throw Error('Expected one truck list.');
      return parseTruckRequest(leg.parts[0].memo);
    }
    const decoded = await decodeFleetMemos(leg.parts.map(p=>p.memo));
    if (decoded.kind!==name || decoded.payload.requestId!==job.id || decoded.payload.view!=='fleet') throw Error('Mismatched request or reply.');
    return decoded.payload;
  }
  async function run() {
    if (working || job?.status!=='publishing') return;
    working=true;
    try {
      // Never resume publication of raw telemetry from an older in-flight journal.
      if (job.privacy !== privacy && job.privacy !== legacy) throw Error('Archived exchange uses a public telemetry format.');
      if (!isDeepStrictEqual(job.wallets,wallets)) throw Error('Message wallet configuration changed during publishing.');
      const tripIds = fleetRoutes.map(r=>r.id);
      const structured = job.privacy === privacy;
      const message = structured ? truckRequest(tripIds) : job.message ?? 'Read trailer temperature, door state and simulated GPS position for all 50 UK trucks.';
      const request = {requestId:job.id,requestedAt:job.createdAt,view:'fleet',tripIds,message,positions:true};
      if (!job.request.parts.length) {
        const memos = structured ? [message] : await encodeFleetMemos('request',request);
        job.request.parts = memos.map(memo=>({memo,status:'queued'}));save();
      }
      const received = await deliver('request',agent,carrier.address);
      if (!isDeepStrictEqual(received,structured ? tripIds : request)) throw Error('Received a different fleet request.');
      if (!job.reply.parts.length) {
        const readings = await readFleet(request);
        if (!isDeepStrictEqual(readings.map(r=>r.tripId),request.tripIds)) throw Error('Incomplete carrier reply.');
        job.salt = randomBytes(32).toString('hex');
        job.readings = readings;
        job.reply.parts = [{memo:fingerprint(job),status:'queued'}];
        save();
      }
      await deliver('reply',carrier,agent.address);
      job.status='confirmed';
    } catch (error) {
      job.status='failed';
      // RPC errors can contain provider details. The journal retains the original signed transactions.
      console.error('Memo exchange stopped', job.id, String(error?.message).slice(0,200));
      job.error='The exchange could not be verified. Check the part receipts below.';
    } finally {
      try {save();} finally {working=false;}
    }
  }
  function kick() {void run().catch(error=>console.error('Memo journal unavailable',error?.code));}
  function start() {
    if (working || (job && Date.now()-Date.parse(job.createdAt)<cooldown)) return snapshot();
    job={id:randomUUID(),privacy,wallets,createdAt:stamp(),status:'publishing',request:{parts:[]},reply:{parts:[]}};
    save();kick();
    return snapshot();
  }
  if (job?.status==='publishing') kick();
  return {start,snapshot};
}
