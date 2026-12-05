import { sensorIdFor, sensorMessage } from '../carrier/protocol.mjs';

const validDuration = ms => Number.isSafeInteger(ms) && ms >= 0 && ms <= 30000;

// Progress is visible immediately. Only the signed envelope can release readings or authorize the log.
export async function readPiStream(response, request, onProgress) {
  if (!response.headers.get('content-type')?.startsWith('application/x-ndjson') || !response.body) throw Error('Invalid Pi stream.');
  const progress = [];
  const maxProgress = 1 + 2 * request.tripIds.length;
  let envelope;
  function accept(line) {
    if (!line.trim()) return;
    const item = JSON.parse(line);
    if (!item || item.requestId !== request.requestId || envelope) throw Error('Unmatched Pi event.');
    if (item.type === 'envelope' && progress.length === maxProgress && item.envelope) {
      envelope = item.envelope;
      return;
    }
    if (progress.length >= maxProgress || !Number.isFinite(Date.parse(item.at))) throw Error('Invalid Pi progress.');
    if (progress.length === 0) {
      if (item.type !== 'received' || !validDuration(item.durationMs)) throw Error('Invalid Pi acknowledgement.');
    } else {
      const id = request.tripIds[Math.floor((progress.length - 1) / 2)];
      const start = progress.length % 2 === 1;
      if (item.type !== (start ? 'sensor-start' : 'sensor-read') || item.tripId !== id
        || item.sensorId !== sensorIdFor(id) || item.message !== sensorMessage || (!start && !validDuration(item.durationMs))) throw Error('Invalid sensor progress.');
    }
    progress.push(item);
    onProgress(item);
  }
  const decoder = new TextDecoder();
  let remainder = '', size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 32768) throw Error('Oversized Pi stream.');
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
  const first = progress[0];
  if (first.at !== payload.events[0].at || first.durationMs !== payload.events[0].durationMs) return false;
  return payload.sensorCalls.every((call, i) => {
    const sent = progress[1 + 2*i], reply = progress[2 + 2*i];
    return call.startedAt === sent.at && call.finishedAt === reply.at && call.durationMs === reply.durationMs
      && [sent,reply].every(event => event.tripId === call.tripId && event.sensorId === call.sensorId && event.message === call.message);
  });
}
