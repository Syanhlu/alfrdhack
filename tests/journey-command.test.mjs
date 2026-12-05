import assert from 'node:assert/strict';
import test from 'node:test';
import { journeyCommand } from '../public/receiving.js';

test('monitoring commands distinguish the included and paid journeys and ignore indirect spending requests', () => {
  assert.equal(journeyCommand('Monitor truck 71 until delivery'), 'free');
  assert.equal(journeyCommand('Please monitor TRK-072 until delivery.'), 'paid');
  assert.equal(journeyCommand('Monitor this shipment until delivery', 'TRK-071'), 'free');
  assert.equal(journeyCommand('Monitor this shipment until delivery', 'TRK-072'), 'paid');
  for (const request of ['Monitor truck 67 until delivery', 'Can you monitor truck 72 until delivery?', 'Do not monitor truck 72 until delivery', 'Monitor truck 72 until delivery for 2 USDC', 'Monitor trucks 71 and 72 until delivery']) {
    assert.equal(journeyCommand(request), null);
  }
});
