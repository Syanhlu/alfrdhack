import test from 'node:test';
import assert from 'node:assert/strict';
import { fleetRoutes, positionAt } from '../public/fleet-routes.mjs';

test('all 50 truck routes stay within the UK operating area and turn back continuously', () => {
  const epoch = Date.UTC(2026, 11, 5);
  assert.equal(fleetRoutes.length, 50);
  for (const [index, route] of fleetRoutes.entries()) {
    assert.equal(route.id, 'TRK-' + String(index + 71).padStart(3, '0'));
    assert.notEqual(route.origin, route.destination);
    for (const [lon, lat] of route.path) assert.ok(lon > -8.5 && lon < 2 && lat > 49.9 && lat < 59);
    // Use zero phase to inspect departure, turn-around and return for every corridor.
    const unshifted = {...route, phase: 0};
    const first = positionAt(unshifted, epoch);
    assert.deepEqual([first.lon, first.lat], route.path[0]);
    const turn = positionAt(unshifted, epoch + route.durationMs);
    const [lon, lat] = route.path.at(-1);
    assert.ok(Math.hypot(turn.lon - lon, turn.lat - lat) < 1e-9);
    assert.equal(turn.destination, route.origin);
    assert.deepEqual(positionAt(unshifted, epoch + 2 * route.durationMs), first);
    const atMiddle = epoch + route.durationMs * 0.5;
    const a = positionAt(unshifted, atMiddle), b = positionAt(unshifted, atMiddle + route.durationMs);
    assert.ok(Math.hypot(a.lon - b.lon, a.lat - b.lat) < 0.000001);
    assert.notDeepEqual([a.lon,a.lat], route.path[0]);
  }
});
