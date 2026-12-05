import test from 'node:test';
import assert from 'node:assert/strict';
import { startFleetWatch } from '../public/fleet-watch.js';

test('starts immediately, polls every six seconds and stops after ten minutes', async t => {
  t.mock.timers.enable({apis:['setInterval','Date'],now:0});
  const starts=[];
  let latest;
  startFleetWatch(async () => { starts.push(Date.now()); return new Date().toISOString(); }, state => latest=state);
  for (let i=0; i<100; i++) {
    await Promise.resolve();
    t.mock.timers.tick(6000);
  }
  assert.equal(latest.status,'complete');
  assert.equal(latest.updates,100);
  assert.equal(latest.elapsedMs,600000);
  assert.equal(starts.at(0),0);
  assert.equal(starts.at(-1),594000);
  t.mock.timers.tick(900000);
  assert.equal(starts.length,100);
});

test('slow requests cannot overlap and stopping lets an already sent update finish exactly once', async t => {
  t.mock.timers.enable({apis:['setInterval','Date'],now:0});
  let finish, latest, started=0;
  const stop=startFleetWatch(()=>{ started++; return new Promise(resolve=>finish=resolve); },state=>latest=state);
  t.mock.timers.tick(19000);
  assert.equal(started,1);
  stop(); stop();
  assert.equal(latest.status,'stopped');
  assert.equal(latest.polling,true);
  finish('last signed sample'); await Promise.resolve();
  t.mock.timers.tick(600000);
  assert.equal(started,1);
  assert.equal(latest.polling,false);
  assert.equal(latest.updates,1);
  assert.equal(latest.elapsedMs,19000);
  assert.equal(latest.lastAt,'last signed sample');
});

test('failed scans preserve the verified count and last timestamp and can recover', async t=>{
  t.mock.timers.enable({apis:['setInterval','Date'],now:0});
  let attempts=0, latest;
  const stop=startFleetWatch(async()=>{
    if (++attempts===2) throw Error('Pi unreachable');
    return 'sample '+attempts;
  },state=>latest=state);
  await Promise.resolve();
  t.mock.timers.tick(6000); await Promise.resolve();
  assert.equal(latest.error,'Pi unreachable'); assert.equal(latest.updates,1); assert.equal(latest.lastAt,'sample 1');
  t.mock.timers.tick(6000); await Promise.resolve();
  assert.equal(latest.error,''); assert.equal(latest.updates,2); assert.equal(latest.lastAt,'sample 3');
  stop();
});
