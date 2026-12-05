import { createPublicKey, verify } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { arrivedAt, dockTrips } from './dock.mjs';
import { readSensor } from './sensor.mjs';

const terms = { amountMicros:1_000_000, minC:0, maxC:6, totalChecks:71 };
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const validDemoId = id => typeof id==='string' && idPattern.test(id);
const keysAre = (obj,keys) => !!obj && typeof obj === 'object' && Object.keys(obj).sort().join(',') === keys;

export function validAgreementAction(body) {
  if (!body || !validDemoId(body.id)) return false;
  if (body.action==='fund') return keysAre(body,'action,id');
  return body.action==='create' && keysAre(body,'action,id,previousId,tripId') &&
    dockTrips.includes(body.tripId) && (body.previousId===null || validDemoId(body.previousId));
}

export function openAgreements({directory,clock=Date.now,sensor=readSensor,runVm,getEvidence,demoId}) {
  const currentPath=join(directory,demoId ? demoId+'.json' : 'freight-agreement.json');
  let current=existsSync(currentPath) ? JSON.parse(readFileSync(currentPath,'utf8')) : null;
  const iso=ms=>new Date(ms).toISOString();
  function persist(next) {
    writeFileSync(currentPath+'.tmp',JSON.stringify(next),{mode:0o600,flush:true});
    renameSync(currentPath+'.tmp',currentPath);
    current=next;
  }
  async function advance() {
    if (current?.vmStatus!=='funded') return;
    const funded=Date.parse(current.fundedAt),now=clock();
    // On the front-screen replay the Pi sends one opening reading, then three six-second samples per update.
    const elapsed=now-funded;
    const due=Math.min(terms.totalChecks,demoId ? 1+3*Math.floor(elapsed/2000) : Math.floor(elapsed/210));
    if (due>current.checked) {
      const next={...current}, start=arrivedAt-(terms.totalChecks-1)*6000;
      if (demoId) next.temperatures=[...current.temperatures];
      for (let index=next.checked;index<due;index++) {
        const sampleAt=start+index*6000, row=sensor(next.tripId,sampleAt);
        if (row?.tripId!==next.tripId || Date.parse(row?.at)!==sampleAt || !Number.isFinite(row.temp)) throw Error('Sensor evidence unavailable.');
        next.checked=index+1;
        if (demoId) next.temperatures.push(row.temp);
        if (next.status!=='held' && (row.temp<terms.minC || row.temp>terms.maxC)) {
          next.status='held';next.reason=row.temp>terms.maxC?'above':'below';next.decidedAt=iso(now);
        }
      }
      persist(next);
    }
    if (current.checked!==terms.totalChecks) return;
    // Funds remain in the vault until the compiled program accepts the signed arrival.
    const result=await runVm(current,getEvidence(current.tripId));
    const warm=current.status==='held';
    if (result.status!==(warm?'review':'paid') || result.heldMicros!==(warm?terms.amountMicros:0) ||
        result.paidMicros!==(warm?0:terms.amountMicros) || !/^[0-9a-f]{64}$/.test(result.fingerprint)) throw Error('Unconfirmed settlement.');
    persist({...current,vmStatus:result.status,fingerprint:result.fingerprint,inEscrowMicros:result.heldMicros,
      paidMicros:result.paidMicros,status:warm?'held':'released',reason:warm?current.reason:'delivered',decidedAt:current.decidedAt||iso(clock())});
  }
  const archive=id=>join(directory,'freight-agreement-'+id+'.json');
  async function apply(command) {
    if (!validAgreementAction(command)) return 400;
    if (command.action==='create') {
      if (current?.id===command.id) return current.tripId===command.tripId ? 200 : 409;
      if ((current?.id??null)!==command.previousId || current?.vmStatus==='funded' || existsSync(archive(command.id))) return 409;
      // Keep the previous agreement and disputed balance when a presenter starts another scenario.
      if (current) writeFileSync(archive(current.id),JSON.stringify(current),{mode:0o600,flush:true});
      persist({id:command.id,tripId:command.tripId,...terms,status:'proposed',createdAt:iso(clock()),fundedAt:null,
        decidedAt:null,checked:0,inEscrowMicros:0,paidMicros:0,reason:null,vmStatus:null,fingerprint:null,
        ...(demoId ? {temperatures:[]} : {})});
    } else {
      if (current?.id!==command.id) return 409;
      if (current.status==='proposed') {
        const result=await runVm(current);
        if (result.status!=='funded' || result.heldMicros!==terms.amountMicros || result.paidMicros!==0) throw Error('Unconfirmed demo deposit.');
        persist({...current,status:'monitoring',fundedAt:iso(clock()),vmStatus:'funded',inEscrowMicros:result.heldMicros});
      }
    }
    return 200;
  }
  // Serialize writes across concurrent visitors and the Pi’s independent timer.
  let queue=Promise.resolve(),tick;
  function enqueue(action) {
    const result=queue.then(action);
    queue=result.catch(()=>{});
    return result;
  }
  function check() {
    if (!tick) tick=enqueue(advance).finally(()=>{tick=null;});
    return tick;
  }
  const timer=demoId ? undefined : setInterval(()=>{void check().catch(()=>{});},500);
  timer?.unref();
  return {apply:command=>enqueue(()=>apply(command)),check,
    snapshot(){return {source:'strawberry-pi',mode:'demo',ledger:'local-solana-vm',asOf:iso(clock()),agreement:current&&{...current}};},
    close(){clearInterval(timer);}};
}

// Each presenter has a separate replay vault. A single clock drives all of them even when their tabs close.
export function openPresenterDemos(options) {
  const directory=join(options.directory,'presenter-replays');
  mkdirSync(directory,{recursive:true,mode:0o700});
  const runs=new Map(), starting=new Map(), capacity=64;
  function open(id) {
    const desk=openAgreements({...options,directory,sensor:readSensor,demoId:id});
    runs.set(id,desk);
    return desk;
  }
  for (const name of readdirSync(directory)) {
    if (name.endsWith('.json') && validDemoId(name.slice(0,-5))) open(name.slice(0,-5));
  }
  function makeRoom() {
    if (runs.size<capacity) return true;
    const old=[...runs.entries()].filter(([id,desk])=>!starting.has(id) && desk.snapshot().agreement?.vmStatus!=='funded');
    old.sort((a,b)=>String(a[1].snapshot().agreement?.createdAt).localeCompare(String(b[1].snapshot().agreement?.createdAt)));
    if (!old.length) return false;
    const [id,desk]=old[0];
    unlinkSync(join(directory,id+'.json'));desk.close();runs.delete(id);return true;
  }
  async function start(id) {
    if (!validDemoId(id)) return 400;
    if (starting.has(id)) return starting.get(id);
    if (!runs.has(id) && !makeRoom()) return 429;
    const desk=runs.get(id) || open(id);
    const promise=(async()=>{
      const created=await desk.apply({action:'create',id,tripId:'TRK-072',previousId:null});
      if (created!==200) return created;
      return desk.apply({action:'fund',id});
    })();
    starting.set(id,promise);
    try {return await promise;} finally {starting.delete(id);}
  }
  const timer=setInterval(()=>{
    for(const desk of runs.values()) if(desk.snapshot().agreement?.vmStatus==='funded') void desk.check().catch(()=>{});
  },500);
  timer.unref();
  return {start,
    async read(id) {
      const desk=runs.get(id);
      if(!desk) return null;
      if(starting.has(id)) await starting.get(id);
      const state=desk.snapshot();
      if(!state.agreement?.fundedAt) return null;
      return state;
    },
    close(){clearInterval(timer);for(const desk of runs.values())desk.close();},
  };
}

export function verifiedAgreement(envelope,pin,now=Date.now(),demoId) {
  const {payload,signature}=envelope||{};
  if (!keysAre(payload,'agreement,asOf,ledger,mode,source') || payload.source!=='strawberry-pi' || payload.mode!=='demo' || payload.ledger!=='local-solana-vm' ||
      !Number.isFinite(Date.parse(payload.asOf)) || Math.abs(now-Date.parse(payload.asOf))>30000 ||
      typeof signature!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) throw Error('Invalid agreement snapshot.');
  const key=createPublicKey({format:'der',type:'spki',key:Buffer.from(pin,'base64')});
  if (key.asymmetricKeyType!=='ed25519' || !verify(null,Buffer.from(JSON.stringify(payload)),key,Buffer.from(signature,'base64'))) throw Error('Invalid Pi signature.');
  const a=payload.agreement;
  if (a!==null) {
    const expectedKeys='amountMicros,checked,createdAt,decidedAt,fingerprint,fundedAt,id,inEscrowMicros,maxC,minC,paidMicros,reason,status,'+(demoId?'temperatures,':'')+'totalChecks,tripId,vmStatus';
    if (!keysAre(a,expectedKeys) ||
        !validDemoId(a.id) || !dockTrips.includes(a.tripId) || !Number.isFinite(Date.parse(a.createdAt)) ||
        !Object.entries(terms).every(([k,v])=>a[k]===v) || !Number.isInteger(a.checked) || a.checked<0 || a.checked>a.totalChecks ||
        !['proposed','monitoring','held','released'].includes(a.status)) throw Error('Invalid agreement terms.');
    const funded=a.status!=='proposed', decided=a.status==='held'||a.status==='released';
    if ((funded ? !(Date.parse(a.fundedAt)>=Date.parse(a.createdAt)) : a.fundedAt!==null) ||
        (decided ? !(Date.parse(a.decidedAt)>=Date.parse(a.fundedAt)) : a.decidedAt!==null) ||
        a.paidMicros!==(a.status==='released'?terms.amountMicros:0) ||
        a.inEscrowMicros!==(funded&&a.status!=='released'?terms.amountMicros:0) ||
        (a.status==='proposed' && a.checked!==0) || (a.status==='released' && a.checked!==a.totalChecks) ||
        (a.status==='held' && a.checked<1) ||
        (a.status==='held' ? !['funded','review'].includes(a.vmStatus) : a.vmStatus!==({proposed:null,monitoring:'funded',released:'paid'})[a.status]) ||
        (a.vmStatus==='review' && a.checked!==a.totalChecks) ||
        (a.vmStatus==='review' || a.vmStatus==='paid' ? !/^[0-9a-f]{64}$/.test(a.fingerprint) : a.fingerprint!==null) ||
        (a.status==='held' ? !['above','below'].includes(a.reason) : a.reason!==(a.status==='released'?'delivered':null))) throw Error('Invalid agreement outcome.');
  }
  if(demoId) {
    if (!a || a.id!==demoId || a.tripId!=='TRK-072' || !['monitoring','held'].includes(a.status) ||
        !Array.isArray(a.temperatures) || a.temperatures.length!==a.checked ||
        !a.temperatures.every(t=>Number.isFinite(t) && t>=0 && t<=80)) throw Error('Invalid temperature replay.');
    const index=a.temperatures.findIndex(t=>t>a.maxC);
    if ((index>=0)!==(a.status==='held') || (a.status==='held' && a.reason!=='above')) throw Error('Invalid replay hold.');
    return {source:payload.source,mode:payload.mode,ledger:payload.ledger,asOf:payload.asOf,verified:true,
      demo:{id:a.id,truckId:a.tripId,status:a.status,amountMicros:a.amountMicros,limitC:a.maxC,checked:a.checked,totalChecks:a.totalChecks,
        payoutMicros:a.paidMicros,heldMicros:a.inEscrowMicros,withheldMicros:index<0?0:a.inEscrowMicros,vmStatus:a.vmStatus,
        fingerprint:a.fingerprint,temperatures:a.temperatures,firstBreachIndex:index<0?null:index}};
  }
  return {...payload,verified:true};
}
