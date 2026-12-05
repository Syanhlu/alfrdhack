import { carrierPublicKey } from './carrier-key.js';

const bytes = text => new TextEncoder().encode(text);
const from64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const clock = value => new Date(value).toISOString().slice(11, 16);
const groupKey = (tripId, batch) => tripId + '/' + batch;
const title = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
let key;
export function fingerprintInput({ payload, signature }) {
  return JSON.stringify({ payload, signature });
}
export async function fingerprint(envelope) {
  const hash = await crypto.subtle.digest('SHA-256', bytes(fingerprintInput(envelope)));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
async function signatureValid(envelope) {
  if (envelope.publicKey !== carrierPublicKey) return false;
  key ??= crypto.subtle.importKey('spki', from64(carrierPublicKey), 'Ed25519', false, ['verify']);
  return crypto.subtle.verify('Ed25519', await key, from64(envelope.signature), bytes(JSON.stringify(envelope.payload)));
}
async function read(path, tripId, batch) {
  const res = await fetch('/api/' + path + '?' + new URLSearchParams({tripId, batch}), { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw Error(path === 'feed' ? 'Carrier readings are unavailable. Recheck this update.' : 'Solana could not be reached.');
  return res.json();
}
function validGroup({payload}, tripId, batch) {
  return payload?.v === 1 && payload.tripId === tripId && payload.batch === batch
    && Array.isArray(payload.samples) && payload.samples.length > 0
    && payload.samples.every((s, i, a) => s && Number.isFinite(s.temp) && Number.isFinite(Date.parse(s.at))
      && ['open','closed'].includes(s.door) && (!i || Date.parse(a[i-1].at) < Date.parse(s.at)));
}
export function matchesSnapshot(snapshot, samples) {
  return Array.isArray(snapshot) && snapshot.length === samples.length && samples.every((s, i) => {
    const row = snapshot[i];
    return row && row.at === s.at && row.temp === s.temp && row.door === s.door;
  });
}
function button(id, label, run) {
  const el = title('button', label);
  el.type = 'button'; el.id = id; el.className = 'btn'; el.onclick = run;
  return el;
}

export function mountJourneyVerifier(host) {
  const entries = new Map();
  let tripIds = [], delivered = false, editedCopy, checking = false, verdict = '';
  let targetBatch, header, groups, activity, checks, message, edit, verify, retry;
  const checkingProof = new Map();

  function initialize() {
    if (header) return;
    host.hidden = false;
    host.classList.add('journey-proof');
    header = title('h3', 'Carrier readings and Solana receipts');
    activity = title('p', 'Each signed group appears when received. Its public receipt shows when Solana recorded the fingerprint.');
    activity.className = 'proof-intro';
    groups = document.createElement('div');
    groups.className = 'proof-groups';
    retry = button('proof-recheck', 'Recheck outstanding receipts', () => {
      for (const entry of entries.values()) if (entry.state !== 'finalized') void reconcile(entry);
    });
    checks = document.createElement('section'); checks.className = 'proof-audit'; checks.hidden = true;
    checks.append(title('h4', 'Delivery record'), title('p', 'Compare the carrier’s received file with its published fingerprints. You can edit a local copy to see which group changes.'));
    edit = button('proof-edit', 'Change one reading in a local copy', () => {
      if (editedCopy) {
        editedCopy = undefined;
        verdict = 'Original readings restored.';
      } else {
        editedCopy = structuredClone(targetBatch.envelope);
        const sample = editedCopy.payload.samples[0];
        const before = sample.temp;
        sample.temp = Number((before + 1).toFixed(1));
        verdict = 'Local copy of ' + editedCopy.payload.tripId + ', group ' + editedCopy.payload.batch + ' at ' + clock(sample.at)
          + ' UTC changed from ' + before.toFixed(1) + '°C to ' + sample.temp.toFixed(1) + '°C. The carrier’s original is still available above.';
      }
      paintCheck();
    });
    verify = button('proof-verify', 'Verify trip', verifyTrip);
    verify.classList.add('primary');
    const controls = document.createElement('div'); controls.className = 'row-actions';
    controls.append(verify, edit);
    message = title('p',''); message.setAttribute('role','status');
    checks.append(controls, message);
    host.replaceChildren(header, activity, groups, retry, checks);
  }

  function paintGroup(entry) {
    const {payload} = entry.envelope;
    const samples = payload.samples;
    const latest = samples.at(-1);
    entry.summary.textContent = 'Group ' + payload.batch + ' · ' + clock(latest.at) + ' UTC · ' + latest.temp.toFixed(1) + '°C';
    const copy = { checking:'Checking Solana…', pending:'Awaiting finalization', unavailable:'Ledger unavailable', finalized:'Matches finalized receipt', mismatch:'Fingerprint differs' };
    entry.label.textContent = copy[entry.state] || 'Carrier signature verified';
    entry.label.dataset.state = entry.state;
    entry.proof.replaceChildren();
    if (entry.receipt?.signature) {
      const a = title('a', 'Solana Explorer ↗'); a.href = 'https://explorer.solana.com/tx/' + entry.receipt.signature + '?cluster=devnet'; a.target = '_blank'; a.rel = 'noopener noreferrer';
      entry.proof.append(a);
    }
    if (entry.receipt?.status === 'finalized') {
      const r = entry.receipt;
      const time = Number.isSafeInteger(r.blockTime) ? ' · estimated block time ' + new Date(r.blockTime * 1000).toISOString().replace('T',' ').replace('.000Z',' UTC') : '';
      entry.proof.append(title('p', 'Slot ' + r.slot + time), title('code', r.digest));
    }
    retry.hidden = !Array.from(entries.values()).some(e => ['pending','unavailable','mismatch'].includes(e.state));
  }
  function add(envelope) {
    const {tripId,batch,samples} = envelope.payload;
    let col = groups.querySelector('[data-trip="' + tripId + '"]');
    if (!col) {
      col = document.createElement('section'); col.dataset.trip = tripId; col.append(title('h4', tripId)); groups.append(col);
    }
    const row = document.createElement('details'), summary = document.createElement('summary');
    const entry = {envelope, row, retries:0, state:'checking', summary:title('span',''), label:title('small',''), proof:document.createElement('div')};
    summary.append(entry.summary,entry.label);
    const list = document.createElement('ul');
    for (const s of samples) list.append(title('li', clock(s.at) + ' UTC · ' + s.temp.toFixed(1) + '°C · door ' + s.door));
    row.append(summary,list,entry.proof); col.append(row);
    entries.set(groupKey(tripId,batch),entry); paintGroup(entry);
    void reconcile(entry);
  }
  function reconcile(entry) {
    if (checkingProof.has(entry)) return checkingProof.get(entry);
    const {tripId,batch} = entry.envelope.payload;
    clearTimeout(entry.poll); entry.state = 'checking'; paintGroup(entry);
    const job = (async () => {
      try {
        const r = await read('anchors',tripId,batch);
        if (r.tripId !== tripId || r.batch !== batch || !['pending','finalized'].includes(r.status)
          || (r.signature != null && !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(r.signature))) throw Error('Invalid receipt.');
        if (r.status === 'finalized' && (!r.signature || !Number.isSafeInteger(r.slot) || r.slot < 1 || !/^[0-9a-f]{64}$/.test(r.digest))) throw Error('Incomplete receipt.');
        entry.receipt = r;
        entry.state = r.status === 'pending' ? 'pending' : (await fingerprint(entry.envelope)) === r.digest ? 'finalized' : 'mismatch';
      } catch { entry.receipt = undefined; entry.state = 'unavailable'; }
      finally {
        checkingProof.delete(entry); paintGroup(entry);
        if (entry.row.isConnected && ['pending','unavailable'].includes(entry.state) && entry.retries < 3) {
          entry.retries++;
          entry.poll = setTimeout(() => { if (host.isConnected) void reconcile(entry); }, 3000 * entry.retries);
        }
      }
    })();
    checkingProof.set(entry, job);
    return job;
  }

  async function receive(to) {
    initialize();
    try {
      for (const tripId of tripIds) {
        for (let batch = 1; batch <= to; batch++) {
          if (entries.has(groupKey(tripId,batch))) continue;
          const envelope = await read('feed',tripId,batch);
          if (!validGroup(envelope,tripId,batch) || !await signatureValid(envelope)) throw Error('Carrier signature or group identity failed for ' + tripId + ', group ' + batch + '.');
          const previous = entries.get(groupKey(tripId,batch-1));
          if (previous && previous.envelope.payload.samples.at(-1).at >= envelope.payload.samples[0].at) throw Error('Overlapping carrier readings. Recheck this update.');
          add(envelope);
        }
      }
      activity.textContent = 'Expand a group for its readings and receipt. Sensor time follows the simulated journey. The block time is when the fingerprint was published on devnet.';
      return true;
    } catch (err) {
      activity.textContent = err.message; return false;
    }
  }

  function paintCheck() {
    edit.textContent = editedCopy ? 'Restore original readings' : 'Change one reading in a local copy';
    edit.disabled = verify.disabled = checking;
    message.textContent = verdict;
  }
  async function verifyTrip() {
    if (checking || !delivered) return;
    checking = true; verdict = 'Comparing signed groups with the recorded fingerprints…'; paintCheck();
    const changes = [], missing = [];
    try {
      for (const entry of entries.values()) {
        if (!entry.receipt || entry.state !== 'finalized') await reconcile(entry);
        const env = entry.envelope;
        const {tripId,batch} = env.payload;
        const name = tripId + ' group ' + batch;
        if (entry.receipt?.status !== 'finalized') { missing.push(name); continue; }
        const copy = entry === targetBatch && editedCopy ? editedCopy : env;
        const fingerprintMatches = (await fingerprint(copy)) === entry.receipt.digest;
        const signatureMatches = await signatureValid(copy);
        if (!fingerprintMatches || !signatureMatches) {
          const temp = env.payload.samples[0].temp.toFixed(1) + '°C → ' + copy.payload.samples[0].temp.toFixed(1) + '°C';
          changes.push(name + (editedCopy && entry === targetBatch ? ' (' + temp + ')' : '') + '. Carrier signature ' + (signatureMatches ? 'valid' : 'failed') + '. Published fingerprint ' + (fingerprintMatches ? 'matches' : 'differs') + '.');
        }
      }
      if (changes.length) verdict = 'Mismatch in ' + changes.join(' ');
      else if (missing.length) verdict = 'Verification incomplete.';
      else verdict = 'Verified. All ' + entries.size + ' groups match their carrier signatures and finalized Solana fingerprints.';
      if (missing.length) verdict += ' Awaiting ledger proof for ' + missing.join(', ') + '.';
    } catch { verdict = 'Verification unavailable. Try the original receipts again.'; }
    finally { checking = false; paintCheck(); }
  }
  return {
    async start(trips) {
      const ids = trips.map(t=>t.id);
      if (!ids.length || ids.some(id => !['TRK-071','TRK-072'].includes(id))) return false;
      tripIds = [...new Set([...tripIds,...ids])];
      if (!await receive(3)) return false;
      for (const trip of trips) {
        const history = [1,2,3].flatMap(batch => entries.get(groupKey(trip.id,batch)).envelope.payload.samples);
        if (!matchesSnapshot(trip.samples, history)) {
          for (let batch = 1; batch <= 3; batch++) {
            const id = groupKey(trip.id,batch);
            const entry = entries.get(id);
            clearTimeout(entry.poll); entry.row.remove(); entries.delete(id);
          }
          activity.textContent = 'The signed report and the carrier’s batch readings differ for ' + trip.id + '. Check the carrier’s version before assigning a bay.';
          return false;
        }
      }
      return true;
    },
    advance() { return receive(4); },
    async deliver() {
      if (!await receive(5)) return false;
      delivered = true; const selectedCopy = tripIds.includes('TRK-072') ? 'TRK-072' : tripIds[0];
      targetBatch = entries.get(groupKey(selectedCopy,3)); checks.hidden = false;
      return true;
    },
    latest(id) {
      for (let b=5;b>=1;b--) {
        const e=entries.get(groupKey(id,b)); if(e) return e.envelope.payload.samples.at(-1);
      }
    },
  };
}
