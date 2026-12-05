// Operator-only devnet publisher. No HTTP endpoint has the carrier fee-payer key.
import { createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { carrier } from '../lib/payments.mjs';
import { trips } from '../lib/telemetry.mjs';
import { batchCount, fingerprint, monitoredTrips, signedBatch, verifyPublishedInput } from '../lib/batches.mjs';
import { from58, memoPrefix, memoProgram, publishedGroup, readAnchor, rpc as devnetRpc, to58 } from '../lib/anchors.mjs';

// Public devnet rate limits are shared. Resubmitting the same signed bytes preserves the transaction signature.
let nextRequestAt = 0;
async function rpc(method, params) {
  for (let attempt = 0; ; attempt++) {
    await delay(Math.max(0, nextRequestAt - Date.now()));
    nextRequestAt = Date.now() + 450;
    try { return await devnetRpc(method, params); }
    catch (err) {
      if (err.status !== 429 || attempt >= 3) throw err;
      const wait = Math.max(1500 * (2 ** attempt), err.retryAfterMs || 0);
      if (wait > 30000) throw Error('Devnet asked to retry in ' + Math.ceil(wait / 1000) + ' seconds. Re-run with the same journal after that wait.');
      nextRequestAt = Date.now() + wait;
      console.log('Devnet rate limited ' + method + '. Retrying the same request in ' + Math.ceil(wait / 1000) + ' seconds.');
    }
  }
}

const registry = new URL('../lib/anchor-manifest.json', import.meta.url);
const readJSON = path => JSON.parse(readFileSync(path, 'utf8'));
const encode = obj => JSON.stringify(obj, null, 2) + '\n';
const config = parseArgs({ options: {
  all: { type: 'boolean' }, 'carrier-key': { type: 'string' }, 'report-key': { type: 'string' }, envelope: { type: 'string' }, journal: { type: 'string' },
}, allowPositionals: true });
const { values, positionals } = config;
if (!values['carrier-key'] || (Boolean(values['report-key']) === Boolean(values.envelope)) || (values.envelope && values.all) || !values.journal ||
    !(values.all ? !positionals.length : positionals.length === 2 && monitoredTrips.includes(positionals[0]) &&
      /^[1-5]$/.test(positionals[1]))) {
  throw Error('Use --all or TRK-071 1, plus --carrier-key FILE --journal DIR and either --report-key FILE or --envelope FILE (one batch; stdin uses a dash).');
}
const signer = createPrivateKey({ key: Buffer.from(readFileSync(values['carrier-key'], 'utf8').trim(), 'base64'), type: 'pkcs8', format: 'der' });
const rawAuthority = createPublicKey(signer).export({ type: 'spki', format: 'der' }).subarray(-32);
if (to58(rawAuthority) !== carrier) throw Error('Unexpected demo carrier fee payer');
const reportKey = values['report-key'] && readFileSync(values['report-key'], 'utf8').trim();
const input = values.envelope && readJSON(values.envelope === '-' ? 0 : values.envelope);
mkdirSync(values.journal, { recursive: true, mode: 0o700 });

function transaction(blockhash, memo) {
  // A single legacy memo instruction with exactly one signature, two account keys and fewer than 128 memo bytes.
  const data = Buffer.from(memo);
  if (data.length >= 128 || from58(blockhash).length !== 32) throw Error('Invalid memo transaction');
  const message = Buffer.concat([Buffer.from([1, 0, 1, 2]), rawAuthority, from58(memoProgram), from58(blockhash),
    Buffer.from([1, 1, 1, 0, data.length]), data]);
  const signature = sign(null, message, signer);
  return { signature: to58(signature), wire: Buffer.concat([Buffer.from([1]), signature, message]).toString('base64') };
}

// linkSync publishes an entire prepared transaction or finds the one another run prepared.
function saveOnce(path, record) {
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, encode(record), { mode: 0o600, flush: true });
  try { linkSync(temp, path); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  finally { unlinkSync(temp); }
  return readJSON(path);
}

async function submit(tripId, batch, memo) {
  for (let attempt = 0; ; attempt++) {
    const path = join(values.journal, tripId + '-' + batch + '-' + attempt + '.json');
    let record;
    try { record = readJSON(path); } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      const { value } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
      record = saveOnce(path, { ...transaction(value.blockhash, memo), memo, expiry: value.lastValidBlockHeight });
    }
    if (record.memo !== memo) throw Error('A different signed batch already occupies ' + basename(path));
    const { value: [status] } = await rpc('getSignatureStatuses', [[record.signature], { searchTransactionHistory: true }]);
    if (status?.err) throw Error('A submitted carrier memo failed on chain: ' + record.signature);
    if (status) return record.signature;
    // Wait for finalized expiry before replacing an unseen transaction. An RPC error never authorizes a replacement.
    if (await rpc('getBlockHeight', [{ commitment: 'finalized' }]) > record.expiry) {
      const { value: [final] } = await rpc('getSignatureStatuses', [[record.signature], { searchTransactionHistory: true }]);
      if (final?.err) throw Error('The original carrier memo failed');
      if (final) return record.signature;
      continue;
    }
    const sent = await rpc('sendTransaction', [record.wire, { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }]);
    if (sent !== record.signature) throw Error('Unexpected devnet signature');
    return sent;
  }
}

const pairs = values.all ? monitoredTrips.flatMap(t => Array.from({ length: batchCount }, (_, i) => [t, i + 1]))
  : [[positionals[0], Number(positionals[1])]];
const history = await rpc('getSignaturesForAddress', [carrier, { commitment: 'finalized', limit: 100 }]);
const pending = [];
for (const [tripId, batch] of pairs) {
  const trip = trips.find(t => t.id === tripId);
  const signed = verifyPublishedInput(input || signedBatch(trip, batch, reportKey), trip, batch);
  const digest = fingerprint(signed), prefix = memoPrefix(tripId, batch), memo = prefix + digest;
  const known = publishedGroup(history, tripId, batch);
  if (known && known.digest !== digest) throw Error('Conflicting on-chain batch for ' + prefix);
  const mapped = readJSON(registry)[tripId]?.[batch];
  const signature = mapped || known?.signature || await submit(tripId, batch, memo);
  pending.push({ tripId, batch, digest, signature });
  console.log(tripId, 'batch', batch, signature);
}
const deadline = Date.now() + 75000;
while (pending.length) {
  const { value: statuses } = await rpc('getSignatureStatuses', [pending.map(p => p.signature), { searchTransactionHistory: true }]);
  for (let i = pending.length - 1; i >= 0; i--) {
    if (statuses[i]?.err) throw Error('Devnet rejected ' + pending[i].signature);
    if (statuses[i]?.confirmationStatus !== 'finalized') continue;
    const { tripId, batch, signature, digest } = pending[i];
    const proof = await readAnchor(signature, tripId, batch, rpc);
    if (proof.status !== 'finalized') continue;
    if (proof.digest !== digest) throw Error('Published hash differs for ' + tripId + ' batch ' + batch);
    const recorded = saveOnce(join(values.journal, tripId + '-' + batch + '.final.json'), { tripId, batch, signature });
    if (recorded.signature !== signature) throw Error('Conflicting finalized journal entry for ' + tripId + ' batch ' + batch);
    pending.splice(i, 1);
    console.log('Finalized', tripId, batch, 'slot', proof.slot);
    await delay(250);
  }
  if (!pending.length) break;
  if (Date.now() > deadline) throw Error('Devnet is still confirming. Re-run with the same journal.');
  await delay(1500);
}

// Writers share a journal. Re-reading after rename recovers a concurrently finalized batch.
for (;;) {
  const before = readFileSync(registry, 'utf8');
  const manifest = JSON.parse(before);
  for (const tripId of monitoredTrips) {
    for (let batch = 1; batch <= batchCount; batch++) {
      let receipt;
      try { receipt = readJSON(join(values.journal, tripId + '-' + batch + '.final.json')); }
      catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      manifest[tripId] ??= {};
      if (manifest[tripId][batch] && manifest[tripId][batch] !== receipt.signature) throw Error('Conflicting public registry entry');
      manifest[tripId][batch] = receipt.signature;
    }
  }
  const after = encode(manifest);
  if (after === before) break;
  const temp = new URL('./.anchor-manifest-' + randomUUID() + '.tmp', registry);
  writeFileSync(temp, after, { flush: true });
  renameSync(temp, registry);
}
