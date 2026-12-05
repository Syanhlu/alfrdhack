import test from 'node:test';
import assert from 'node:assert/strict';
import { startFleetWatch } from '../public/fleet-watch.js';

test('foreground tracking runs every six seconds, including after ten minutes', async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
  let current, calls=0;
  const watch=startFleetWatch(async()=>++calls,s=>current=s);
  watch.setActive(true); t.mock.timers.tick(0);
  for(let i=0;i<102;i++){await Promise.resolve(); t.mock.timers.tick(6000);}
  await Promise.resolve();
  assert.equal(calls,103); assert.equal(current.updates,103);
  watch.setActive(false); t.mock.timers.tick(600000); assert.equal(calls,103);
  watch.setActive(true); t.mock.timers.tick(0); assert.equal(calls,104);
  watch.setActive(false);
});

test('hidden and restored tabs coalesce a pending request and retry only after it finishes',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
  let current,calls=0,finish;
  const watch=startFleetWatch(()=>{calls++;return new Promise(resolve=>finish=resolve);},s=>current=s);
  watch.setActive(true); t.mock.timers.tick(0);
  watch.setActive(false); watch.setActive(true); t.mock.timers.tick(20000);
  assert.equal(calls,1);
  finish('sample'); await Promise.resolve(); assert.equal(current.updates,1);
  t.mock.timers.tick(0); assert.equal(calls,2);
  watch.setActive(false); finish('last');await Promise.resolve();t.mock.timers.tick(50000);
  assert.equal(current.active,false);assert.equal(current.lastAt,'last');assert.equal(calls,2);
});

test('a transient failure keeps the previous verified timestamp and recovers on the next pull',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
  let attempts=0,current;
  const watch=startFleetWatch(async()=>{
    if(++attempts===2)throw Error('Pi unreachable');return 'sample '+attempts;
  },s=>current=s);
  watch.setActive(true);t.mock.timers.tick(0);await Promise.resolve();
  t.mock.timers.tick(6000);await Promise.resolve();
  assert.equal(current.error,'Pi unreachable');assert.equal(current.lastAt,'sample 1');assert.equal(current.updates,1);
  t.mock.timers.tick(6000);await Promise.resolve();
  assert.equal(current.error,'');assert.equal(current.lastAt,'sample 3');
  watch.setActive(false);watch.setActive(true,true);t.mock.timers.tick(5999);assert.equal(attempts,3);
  t.mock.timers.tick(1);assert.equal(attempts,4);watch.setActive(false);
});
