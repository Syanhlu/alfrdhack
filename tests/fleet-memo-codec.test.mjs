import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeFleetMemos, decodeFleetMemos, maxFleetMemoBytes } from '../public/fleet-memo-codec.mjs';
import { fleetRoutes } from '../public/fleet-routes.mjs';
import { readSensor } from '../carrier/sensor.mjs';

const requestId = 'ccefe1b9-37e5-4ef9-9f9d-9aa0c909c416';
const now = Date.UTC(2026,11,5,12,0,0,123);
const requestedAt = new Date(now).toISOString();
const fleet = fleetRoutes.map(r=>r.id);
const request = {requestId,requestedAt,view:'fleet',tripIds:fleet,positions:true,
  message:'Read trailer temperature, door state and simulated GPS position for all 50 UK trucks.'};
const reply = {requestId,view:'fleet',readings:fleet.map((id,i)=>readSensor(id,now+66*i,true))};

test('one real fleet request and a multi-part 50-truck reply round-trip without GPS or timestamp loss', async () => {
  for (const [kind,payload] of [['request',request],['reply',reply]]) {
    const parts = await encodeFleetMemos(kind,payload);
    assert.ok(kind==='request' ? parts.length===1 : parts.length>1);
    assert.ok(parts.every(s=>/^[0-9a-f]+$/.test(s) && Buffer.byteLength(s)<=maxFleetMemoBytes));
    assert.ok(parts.join('').length < Buffer.byteLength(JSON.stringify(payload))*2);
    assert.deepEqual(await decodeFleetMemos(parts.reverse()),{kind,payload});
  }
});

test('journey access reference, unicode message, negative temperature and optional history survive boundaries', async () => {
  const message='Read 40 seconds · 7.8°C · Pass reference: cold-relay-pi-20261205-PI-072';
  const paidRequest={requestId,requestedAt,view:'journey',tripIds:['TRK-072'],message};
  const paidReply={requestId,view:'journey',readings:[readSensor('TRK-072',now)],
    history:Array.from({length:5},(_,i)=>({...readSensor('TRK-072',now-40000+i*10000),temp:-1.5}))};
  for (const [kind,payload] of [['request',paidRequest],['reply',paidReply]]) {
    const parts=await encodeFleetMemos(kind,payload,{maxMemoBytes:101});
    assert.ok(parts.every(p=>p.length<=101));
    assert.deepEqual(await decodeFleetMemos(parts),{kind,payload});
  }
});

test('rejects missing, duplicate, edited or foreign parts, and changing the exchange identity', async () => {
  const parts=await encodeFleetMemos('reply',reply);
  const changed=await encodeFleetMemos('reply',{...reply,readings:reply.readings.map(r=>({...r,temp:Number((r.temp+1).toFixed(1))}))});
  const foreign=await encodeFleetMemos('reply',{...reply,requestId:'22dde1b9-37e5-4ef9-9f9d-9aa0c909c416'});
  for (const bad of [[],parts.slice(1),[parts[1],...parts.slice(1)],[changed[0],...parts.slice(1)],
    [foreign[0],...parts.slice(1)],parts.map(p=>p.replace(requestId.slice(0,8),'12345678')),
    [parts[0].slice(0,-2)+'af',...parts.slice(1)],[parts[0]+'0',...parts.slice(1)]]) {
    await assert.rejects(decodeFleetMemos(bad));
  }
});

test('invalid input cannot silently produce a different committed reading', async () => {
  const reading=reply.readings[0];
  for (const overrides of [{temp:7.88},{tripId:'TRK-000'},{position:{lat:NaN,lon:2}},{door:'unknown'},
    {at:'2026-12-05'}, {position:{lat:51,lon:Infinity}}]) {
    await assert.rejects(encodeFleetMemos('reply',{...reply,readings:[{...reading,...overrides}]}));
  }
  await assert.rejects(encodeFleetMemos('request',{...request,tripIds:['TRK-072','TRK-072']}));
  await assert.rejects(encodeFleetMemos('request',{...request,message:'Invalid \ud800'}));
});

test('longer intervals retain complete millisecond offsets', async () => {
  const payload = {requestId,view:'fleet',readings:[readSensor('TRK-071',now), readSensor('TRK-072',now+120123)]};
  const parts = await encodeFleetMemos('reply',payload);
  assert.deepEqual(await decodeFleetMemos(parts),{kind:'reply',payload});
});
