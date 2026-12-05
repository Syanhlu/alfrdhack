import test from 'node:test';
import assert from 'node:assert/strict';
import {makeReport,parseReport} from '../public/fleet-reports.js';

function history() {
  const start=Date.UTC(2026,11,5);
  const trucks=['TRK-071','TRK-072'].map((tripId,n)=>({tripId,readings:Array.from({length:21},(_,i)=>({
    at:new Date(start+i*6000).toISOString(),temp:n ? 7+i/20 : i===0?7.8:5,
    door:!n && i===0?'open':'closed'}))}));
  return {source:'strawberry-pi',verified:true,intervalMs:6000,from:new Date(start).toISOString(),to:trucks[0].readings.at(-1).at,trucks};
}
test('comparison ranks the sustained warm truck, quantifies reported door history and respects a time window',()=>{
  const q=parseReport('Compare trucks 71 and 72 for the last 1 minute');
  assert.deepEqual(q,{ids:['TRK-071','TRK-072'],windowMs:60000});
  const r=makeReport(history(),q);
  assert.equal(r.rows[0].id,'TRK-072');assert.equal(r.rows[0].level,'red');
  assert.equal(r.rows[0].currentRun,60000);assert.equal(r.count,22);assert.match(r.action,/dispatch/);
  assert.equal(r.rows[1].openSamples,0);
});
test('fleet alerts use current readings; data gaps and closed passes do not become evidence',()=>{
  const h=history();h.trucks[1].readings=h.trucks[1].readings.filter((_,i)=>i<5||i===20);
  const r=makeReport(h,parseReport('Which trucks have alerts?'));
  assert.equal(r.rows.length,1);assert.equal(r.rows[0].currentRun,0);assert.equal(r.level,'amber');
  h.trucks.pop();h.restrictedTrips=['TRK-072'];
  assert.throws(()=>makeReport(h,parseReport('report on TRK-072')),e=>e.restricted===true);
  assert.match(makeReport(h,parseReport('fleet')).headline,/in range/);
});
test('unsupported requests and history windows get an actionable reply',()=>{
  for(const question of ['report 38','what about yesterday','pay truck 72','send 20 SOL','compare 71 72 73','truck 72 for the last 11 minutes','truck 72 over the last 0 seconds']) assert.throws(()=>parseReport(question));
  assert.equal(parseReport('pull an old data report').ids.length,0);
});

test('a point-in-time question selects the actual earlier sample',()=>{
  const q=parseReport('What was the door on truck 71 doing 2 minutes ago?');
  const r=makeReport(history(),q);
  assert.equal(r.rows[0].last.door,'open');assert.equal(r.count,1);
  assert.equal(r.start,Date.UTC(2026,11,5));assert.equal(r.start,r.end);assert.equal(r.pointInTime,true);
  assert.deepEqual(parseReport('Which trucks are above 6°C?').ids,[]);
});
