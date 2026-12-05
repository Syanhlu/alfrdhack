import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { maxRequestAgeMs } from './protocol.mjs';

const rotationBytes = 2 * 1024 * 1024;
const retryMs = maxRequestAgeMs + 30_000;

export function openAgentLog(directory, clock) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, 'agent.jsonl');
  const logged = new Map();
  for (const path of [file + '.1', file]) {
    if (!existsSync(path)) continue;
    const data = readFileSync(path);
    const end = data.lastIndexOf(10) + 1;
    // A power cut can leave an unacknowledged final line incomplete.
    if (path === file && end < data.length) truncateSync(file, end);
    for (const line of data.subarray(0, end).toString('utf8').split('\n').filter(Boolean)) {
      const row = JSON.parse(line);
      if (Date.parse(row.loggedAt) >= clock() - retryMs) logged.set(row.requestId, row);
    }
  }

  let bytes = existsSync(file) ? statSync(file).size : 0;

  function record(input, issued) {
    if (!input || Object.keys(input).sort().join(',') !== 'requestId,signature,summary' || typeof input.summary !== 'string'
      || !input.summary.trim() || input.summary.length > 512 || /[\u0000-\u001f\u007f]/.test(input.summary)
      || typeof input.requestId !== 'string' || typeof input.signature !== 'string') {
      return { status: 400, data: { message: 'Invalid agent log.' } };
    }
    const { requestId, signature, summary } = input;
    const now = clock();
    for (const [id, row] of logged) if (Date.parse(row.loggedAt) < now - retryMs) logged.delete(id);
    const prior = logged.get(requestId);
    if (prior) {
      if (prior.signature !== signature || prior.summary !== summary) return { status: 409, data: { message: 'Conflicting log for this request.' } };
      return { status: 200, data: { requestId, loggedAt: prior.loggedAt } };
    }
    const entry = issued.get(requestId);
    if (!entry || entry.expires < now || entry.envelope?.signature !== signature) return { status: 409, data: { message: 'No matching issued response.' } };
    const row = { requestId, signature, summary, tripIds: entry.payload.tripIds, view: entry.payload.view, loggedAt: new Date(now).toISOString() };
    const line = JSON.stringify(row) + '\n';
    try {
      if (bytes >= rotationBytes) { renameSync(file, file + '.1'); bytes = 0; }
      const fd = openSync(file, 'a', 0o600);
      try { writeFileSync(fd, line); fsyncSync(fd); } finally { closeSync(fd); }
      bytes += Buffer.byteLength(line); logged.set(requestId, row);
      return { status: 200, data: { requestId, loggedAt: row.loggedAt } };
    } catch { return { status: 503, data: { message: 'Agent log temporarily unavailable.' } }; }
  }
  return { record, alreadyLogged(id) {
    const row = logged.get(id);
    return row && Date.parse(row.loggedAt) >= clock() - retryMs;
  } };
}
