import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dispatchReport} from '../public/buyer.js';

const journeys = [
  {tripId:'TRK-071',status:'clear',action:'Receive as planned.'},
  {tripId:'TRK-072',status:'attention',action:'Ask the carrier to inspect this load.'},
];
test('the buyer compares only its own journey summaries and ranks the dispatch call first',()=>{
  const report = dispatchReport('Compare trucks 71 and 72 over the last 10 minutes.',journeys);
  assert.match(report.title,/Call dispatch about TRK-072/);
  assert.deepEqual(report.rows.map(row=>row.tripId),['TRK-072','TRK-071']);
  assert.equal(dispatchReport('Review TRK-071',journeys).rows.length,1);
  for (const query of ['Show the readings for 72','Truck 83','What is a strawberry?']) {
    assert.equal(dispatchReport(query,journeys).rows,undefined);
  }
  assert.match(dispatchReport('Which truck should dispatch call?',[]).title,/Waiting/);
});
