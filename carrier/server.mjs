import { createServer } from 'node:http';
import { createHash, createPrivateKey, createPublicKey, sign, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { maxRequestAgeMs, validRequest, validWalletAddress } from './protocol.mjs';
import { openAgentLog } from './log.mjs';
import { readSensor } from './sensor.mjs';

const maxBytes = 2048;
const digest = text => createHash('sha256').update(text).digest();
const reply = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

export function createCarrierServer({ token, signingKey, settlementWallet, stateDir, sensor = readSensor, clock = Date.now }) {
  if (typeof token !== 'string' || token.length < 32) throw Error('STRAWBERRY_TOKEN must contain at least 32 characters');
  if (!validWalletAddress(settlementWallet)) throw Error('Expected a Solana PI_CARRIER_WALLET');
  const log = openAgentLog(stateDir, clock);
  const privateKey = createPrivateKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'pkcs8' });
  if (privateKey.asymmetricKeyType !== 'ed25519') throw Error('Expected an Ed25519 STRAWBERRY_SIGNING_KEY');
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  const bearer = digest('Bearer ' + token);
  const recent = new Map();
  const time = () => new Date(clock()).toISOString();

  return createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
    if (req.url === '/health' && req.method === 'GET') return reply(res, 200, { service: 'strawberry-pi', status: 'ok' });
    if (!['/v1/fleet/read','/v1/fleet/log'].includes(req.url)) return reply(res, 404, { message: 'Unknown route.' });
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return reply(res, 405, { message: 'Use POST.' }); }
    if (!timingSafeEqual(bearer, digest(req.headers.authorization || ''))) return reply(res, 401, { message: 'Unauthorised.' });
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(res, 415, { message: 'Use application/json.' });

    const received = time();
    let request;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBytes) return reply(res, 413, { message: 'Request too large.' });
        chunks.push(chunk);
      }
      request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { return reply(res, 400, { message: 'Invalid JSON.' }); }

    if (req.url === '/v1/fleet/log') {
      const { status, data } = log.record(request, recent);
      return reply(res, status, data);
    }
    const now = clock();
    if (!validRequest(request, now)) return reply(res, 400, { message: 'Invalid or expired fleet request.' });
    const { requestId, requestedAt, tripIds, view } = request;
    for (const [id, entry] of recent) if (entry.expires < now) recent.delete(id);
    const previous = recent.get(requestId);
    if (previous) {
      if (previous.payload.view !== view || previous.payload.requestedAt !== requestedAt || JSON.stringify(previous.payload.tripIds) !== JSON.stringify(tripIds)) {
        return reply(res, 409, { message: 'Request ID already belongs to another request.' });
      }
      return reply(res, 200, previous.envelope);
    }
    if (log.alreadyLogged(requestId)) return reply(res, 409, { message: 'Completed request. Issue a fresh request ID.' });
    if (recent.size >= 1024) return reply(res, 429, { message: 'Too many recent requests.' });
    try {
      const readings = tripIds.map(id => sensor(id, clock()));
      let history;
      if (view === 'journey') {
        const latest = readings[0];
        const at = Date.parse(latest.at);
        history = [40,30,20,10].map(seconds => sensor(latest.tripId, at - seconds * 1000));
        history.push(latest);
      }
      const events = [{ step: 'received', at: received }, { step: 'sensors-read', at: time() }, { step: 'response-ready', at: time() }];
      const payload = { v: 1, source: 'strawberry-pi', simulated: true, settlementWallet, view, requestId, requestedAt, tripIds, events, readings };
      if (history) Object.assign(payload, { historyMode: 'simulated-reconstruction', history });
      const signature = sign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString('base64');
      const envelope = { payload, signature, publicKey };
      recent.set(requestId, { expires: Date.parse(requestedAt) + maxRequestAgeMs, payload, envelope });
      return reply(res, 200, envelope);
    } catch { return reply(res, 503, { message: 'Sensor read or signature unavailable.' }); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.STRAWBERRY_PORT || 18765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid STRAWBERRY_PORT');
  const server = createCarrierServer({ token: process.env.STRAWBERRY_TOKEN, signingKey: process.env.STRAWBERRY_SIGNING_KEY,
    settlementWallet: process.env.PI_CARRIER_WALLET, stateDir: process.env.STATE_DIRECTORY || '/var/lib/cold-relay-strawberry' });
  server.listen(port, '127.0.0.1', () => console.log('Strawberry carrier listening on 127.0.0.1:' + port));
}
