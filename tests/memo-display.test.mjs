import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFleetMemos, decodeFleetMemos } from '../public/fleet-memo-codec.mjs';
import { displayExchange } from '../api/memo-display.mjs';

test('display converts the original text field of a multipart wallet request back from UTF-8 hex', async()=>{
  const id='2ac9f11c-7851-43af-9840-2ca7133dd631',message='Read café 🍓 / London';
  const memos=await encodeFleetMemos('request',{requestId:id,requestedAt:'2026-12-05T12:00:00.000Z',view:'fleet',tripIds:['TRK-071'],message},{maxMemoBytes:96});
  assert.ok(memos.length>1);
  const parts=memos.reverse().map(memo=>({status:'confirmed',memo,signature:'2'.repeat(88)}));
  const state={network:'devnet',exchange:{id,privacy:'commitment-v1',status:'confirmed',request:{parts},
    readings:[{temp:7.1}],fingerprintVerified:true,reply:{parts:[{memo:'c203'+id.replaceAll('-','')+'f'.repeat(64),status:'confirmed',signature:'2'.repeat(88)}]}}};
  const visible=displayExchange(state);
  const {payload,messageHex}=await decodeFleetMemos(visible.request.map(p=>p.memo),{includeMessageHex:true});
  assert.equal(payload.message,message);
  assert.equal(messageHex,Buffer.from(message,'utf8').toString('hex'));
  assert.equal(Buffer.from(messageHex,'hex').toString('utf8'),message);
  assert.deepEqual(visible.fingerprint,{hex:'f'.repeat(64),verified:true,signature:'2'.repeat(88)});
  assert.ok(!JSON.stringify(visible).includes('readings'));
  delete state.exchange.privacy;
  state.exchange.reply.parts=[{memo:'legacy-reading',status:'confirmed'}];
  assert.equal(displayExchange(state).fingerprint,null);
});
