import assert from 'node:assert/strict';
import test from 'node:test';
import { liveCommand, streamFleet } from '../public/live-fleet.js';

const time='2026-12-05T13:37:00.000Z';
function frames(view='fleet') {
  const event={requestId:'r-418',at:time,durationMs:12};
  const ids = view==='journey' ? ['TRK-072'] : Array.from({length:50},(_,i)=>'TRK-'+String(71+i).padStart(3,'0'));
  const sequence = [['fleet-selected'],['sent'],['received'],...ids.map(id=>['sensor-request',id]),
    ...ids.slice().reverse().map(id=>['sensor-reply',id]),
    ['sensors-read'],['response-ready'],['verified'],['logged']];
  const records=sequence.map(([step,tripId])=>({...event,type:'step',step,tripId}));
  const sensor=id=>({tripId:id,at:time,temp:5.2,door:'closed',position:{lat:52.1,lon:-1.2}});
  return [...records,{...event,type:'complete',verified:true,source:'strawberry-pi',simulated:true,settlementWallet:'HoApr6V1uc8GiGXzkGDrBPNw3VKvMfkShUQjr7JSs7x6',loggedAt:time,
    readings:ids.map(sensor),
    ...(view==='journey'?{historyMode:'simulated-reconstruction',history:[sensor('TRK-072')]}:{})}];
}
function ndjson(records) {
  const raw=new TextEncoder().encode(records.map(frame=>JSON.stringify(frame)).join('\n')+'\n');
  return async()=>new Response(new ReadableStream({start(controller) {
    controller.enqueue(raw.slice(0,19)); controller.enqueue(raw.slice(19)); controller.close();
  }}));
}
test('fleet requests route independently of paid journey commands',()=>{
  for(const s of ['fleet','check all trucks','request fleet readings','Get the live fleet temperatures']) assert.equal(liveCommand(s),'fleet');
  for(const s of ['open live truck 72 pass','refresh PI-072 history']) assert.equal(liveCommand(s),'journey');
  for(const s of ['Do not open live truck 72 pass','What does live truck 72 cost?', 'Monitor truck 72 until delivery']) assert.equal(liveCommand(s),null);
});
test('handles split NDJSON, requires scoped readings and a matching signed and logged completion',async()=>{
  for(const v of ['fleet','journey']){
    const progress=[];const data=await streamFleet(v, event=>progress.push(event.step),ndjson(frames(v)));
    assert.equal(progress.at(-1),'logged');assert.equal(data.requestId,'r-418');
    assert.equal(data.readings.length,v==='fleet'?50:1);
  }
  const wrong=frames();wrong[3].requestId='other';await assert.rejects(streamFleet('fleet',()=>{},ndjson(wrong)),/matched/);
  const missing=frames();missing.splice(-2,1);await assert.rejects(streamFleet('fleet',()=>{},ndjson(missing)),/unverified/);
  const swapped=frames();swapped[3].step='verified';await assert.rejects(streamFleet('fleet',()=>{},ndjson(swapped)),/sequence/);
  const repeated=frames();repeated.at(-1).readings[1]=repeated.at(-1).readings[0];
  await assert.rejects(streamFleet('fleet',()=>{},ndjson(repeated)),/unverified/);
  const lostFix=frames();lostFix.at(-1).readings[15].position={lat:112,lon:1};
  await assert.rejects(streamFleet('fleet',()=>{},ndjson(lostFix)),/unverified/);
  const bad=frames();bad.at(-1).readings[1].door='broken';await assert.rejects(streamFleet('fleet',()=>{},ndjson(bad)),/unverified/);
  await assert.rejects(streamFleet('fleet',()=>{},ndjson(frames().slice(0,-1))),/confirmed its log/);
});
test('preserves Pi downtime and non-streaming gateway errors',async()=>{
  await assert.rejects(streamFleet('fleet',()=>{},ndjson([{type:'error',requestId:'r1',message:'Pi offline'}])),/Pi offline/);
  await assert.rejects(streamFleet('journey',()=>{},async()=>Response.json({message:'Pass still pending'},{status:409})),/Pass still pending/);
});

test('checks concurrent sensor calls by truck and requires every reply before the sweep finishes',async()=>{
  const orphan=frames(); orphan[3].step='sensor-reply';
  await assert.rejects(streamFleet('fleet',()=>{},ndjson(orphan)),/sequence/);
  const missing=frames(); missing.splice(53,1);
  await assert.rejects(streamFleet('fleet',()=>{},ndjson(missing)),/sequence/);
  const invalidTrip=frames(); invalidTrip[3].tripId='TRK-072';
  await assert.rejects(streamFleet('fleet',()=>{},ndjson(invalidTrip)),/sequence/);
  for(const durationMs of [null,-1,'650']) {
    const delayed=frames(); delayed[4].durationMs=durationMs;
    await assert.rejects(streamFleet('fleet',()=>{},ndjson(delayed)),/sequence/);
  }
  const duplicate=frames(); duplicate.splice(4,0,duplicate[3]);
  await assert.rejects(streamFleet('fleet',()=>{},ndjson(duplicate)),/sequence/);
});
