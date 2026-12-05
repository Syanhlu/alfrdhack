import { sensorIdFor, sensorMessageFor } from '../carrier/protocol.mjs';

const validDuration = ms => Number.isSafeInteger(ms) && ms >= 0 && ms <= 30000;

// Progress is visible immediately. Only the signed envelope can release readings or authorize the log.
export async function readPiStream(response, request, onProgress) {
  if (!response.headers.get('content-type')?.startsWith('application/x-ndjson') || !response.body) throw Error('Invalid Pi stream.');
  const expected = new Set(request.tripIds);
  const progress = {starts:new Map(), replies:new Map()};
  let envelope;
  function accept(line) {
    if (!line.trim()) return;
    const item = JSON.parse(line);
    if (!item || item.requestId !== request.requestId || envelope) throw Error('Unmatched Pi event.');
    if (item.type === 'envelope' && progress.replies.size === expected.size && item.envelope) {
      envelope = item.envelope;
      return;
    }
    if (!Number.isFinite(Date.parse(item.at))) throw Error('Invalid Pi progress.');
    if (!progress.received) {
      if (item.type !== 'received' || !validDuration(item.durationMs)) throw Error('Invalid Pi acknowledgement.');
      progress.received = item;
    } else {
      const id = item.tripId;
      if (!expected.has(id) || item.sensorId !== sensorIdFor(id) || item.message !== sensorMessageFor(request,id)) throw Error('Invalid sensor progress.');
      if (item.type === 'sensor-start' && !progress.starts.has(id)) progress.starts.set(id, item);
      else if (item.type === 'sensor-read' && progress.starts.has(id) && !progress.replies.has(id) && validDuration(item.durationMs)) progress.replies.set(id, item);
      else throw Error('Invalid sensor sequence.');
    }
    onProgress(item);
  }
  const decoder = new TextDecoder();
  let remainder = '', size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 8192 + 1536 * expected.size) throw Error('Oversized Pi stream.');
    remainder += decoder.decode(chunk, {stream:true});
    const lines = remainder.split('\n');
    remainder = lines.pop();
    for (const line of lines) accept(line);
  }
  accept(remainder + decoder.decode());
  if (!envelope) throw Error('Missing signed Pi response.');
  return { envelope, progress };
}

export function matchesSignedProgress(payload, progress) {
  const first = progress.received;
  if (first.at !== payload.events[0].at || first.durationMs !== payload.events[0].durationMs) return false;
  return payload.sensorCalls.every(call => {
    const sent = progress.starts.get(call.tripId), reply = progress.replies.get(call.tripId);
    return sent && reply && call.startedAt === sent.at && call.finishedAt === reply.at && call.durationMs === reply.durationMs
      && [sent,reply].every(event => event.tripId === call.tripId && event.sensorId === call.sensorId && event.message === call.message);
  });
}
