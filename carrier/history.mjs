import { createPublicKey, verify } from 'node:crypto';
import { fleetRoutes } from '../public/fleet-routes.mjs';
import { readSensor } from './sensor.mjs';

const intervalMs = 6000;
const windowMs = 600000;
const truckIds = fleetRoutes.map(route=>route.id);

export function openFleetHistory(clock = Date.now, sensor = readSensor) {
  const bucket = ms => Math.floor(ms / intervalMs) * intervalMs;
  const firstLive = bucket(clock());
  const batches = [];
  function record(at) {
    const readings = truckIds.map(id=>{
      const {temp,door} = sensor(id,at);
      return {at:new Date(at).toISOString(),temp,door};
    });
    batches.push({at,readings});
    while (batches[0].at < at-windowMs) batches.shift();
  }
  // Seed the first ten minutes from the Pi model; subsequent buckets are sampled in the running service.
  for (let at=firstLive-windowMs;at<=firstLive;at+=intervalMs) record(at);
  function sample() {
    const at=bucket(clock());
    if (at>batches.at(-1).at) record(at);
  }
  const timer=setInterval(sample,intervalMs);
  timer.unref();
  return {
    read() {
      sample();
      return {source:'strawberry-pi',simulated:true,generatedAt:new Date(clock()).toISOString(),
        from:new Date(batches[0].at).toISOString(),to:new Date(batches.at(-1).at).toISOString(),intervalMs,
        reconstructedBefore:batches[0].at<firstLive?new Date(firstLive).toISOString():null,
        trucks:truckIds.map((tripId,i)=>({tripId,readings:batches.map(b=>b.readings[i])}))};
    },
    close() {clearInterval(timer);}
  };
}

export function verifiedHistory(envelope,pin,now=Date.now()) {
  const {payload,signature}=envelope||{};
  if (!payload || !pin || typeof signature!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) throw Error('Missing signed fleet history.');
  const key=createPublicKey({key:Buffer.from(pin,'base64'),type:'spki',format:'der'});
  if(key.asymmetricKeyType!=='ed25519'||!verify(null,Buffer.from(JSON.stringify(payload)),key,Buffer.from(signature,'base64'))) throw Error('Invalid fleet history signature.');
  const generated=Date.parse(payload.generatedAt),from=Date.parse(payload.from),to=Date.parse(payload.to);
  if(payload.source!=='strawberry-pi'||payload.simulated!==true||payload.intervalMs!==intervalMs ||
      ![generated,from,to].every(Number.isFinite)||Math.abs(now-generated)>30000||from>to||to-from>windowMs||
      generated<to||generated-to>intervalMs||payload.trucks?.length!==truckIds.length) throw Error('Invalid fleet history window.');
  for (const [i,truck] of payload.trucks.entries()) {
    const rows=truck.readings;
    if(truck.tripId!==truckIds[i]||!Array.isArray(rows)||!rows.length||rows.length>101 ||
       rows[0].at!==payload.from||rows.at(-1).at!==payload.to) throw Error('Incomplete fleet history.');
    let last=-Infinity;
    for(const row of rows){
      const at=Date.parse(row.at);
      if(!Number.isFinite(at)||at%intervalMs!==0||at<=last||!Number.isFinite(row.temp)||row.temp < -50||row.temp>80||
          !['open','closed'].includes(row.door)) throw Error('Invalid sensor history.');
      last=at;
    }
  }
  return payload;
}
