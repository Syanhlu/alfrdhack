import test from 'node:test';
import assert from 'node:assert/strict';
import { fleetCondition } from '../public/fleet-condition.mjs';

test('the map and fleet list classify the same temperature and door readings', () => {
  for (const [temp,door,expected] of [
    [0,'closed','green'], [6,'closed','green'], [6.1,'closed','red'], [-0.1,'closed','red'],
    [7.8,'open','yellow'], [2,'open','yellow'], [undefined,'closed','unknown'], [3,'unreported','unknown']
  ]) assert.equal(fleetCondition({temp,door}).level,expected);
  assert.equal(fleetCondition().level,'unknown');
});
