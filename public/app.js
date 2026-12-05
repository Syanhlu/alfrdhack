import { makeAgentRunner } from './agent-runner.js';
import { mountAgentConsole } from './agent-ui.js';
import { liveCommand, mountLiveFleet } from './live-fleet.js';
import { mountReceiving, reviewReport } from './receiving.js';

import { carrierPublicKey } from './carrier-key.js';
const $ = id => document.getElementById(id);
const labels = { warm: 'Too warm', cold: 'Too cold', normal: 'In range', stale: 'Stale feed' };
const sampleEnd = new Date('2026-12-05T12:00:00Z');
const examples = [
  ['TRK-042', 'Strawberries', 'Maidstone', 'New Covent Garden Market', 'Weald Refrigerated Transport', [2, 6], [3.4, 3.6, 5.8, 7.8], 1, 'warm'],
  ['TRK-018', 'Leafy greens', 'Spalding', 'New Spitalfields Market', 'Fenland Cargo', [1, 5], [3.1, 3.0, 3.2, 3.2], 2, 'normal'],
  ['TRK-067', 'Table grapes', 'Tilbury', 'Western International Market', 'Thames Chilled Freight', [0, 4], [2.6, 2.2, 2.2, 2.4], 34, 'stale'],
].map(([id, cargo, origin, destination, carrier, range, temps, delay, status]) => {
  const samples = temps.map((temp, i) => ({ at: new Date(+sampleEnd - delay * 60000 - [55, 35, 15, 0][i] * 60000).toISOString(), temp }));
  return { id, name: id, cargo, origin, destination, carrier, range, samples, status, sampledAt: samples.at(-1).at };
});
let trips = examples;
let selected = examples[0].id;
let asOf = sampleEnd.toISOString();
let online = false;
const access = new Map();
const verified = new Set();
const inFlight = new Set();
let resolutions;
try {
  resolutions = new Map(JSON.parse(sessionStorage.getItem('trip-resolutions') || '[]'));
} catch {
  resolutions = new Map();
}
const drafts = new Map();
const utc = date => new Date(date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const current = () => trips.find(t => t.id === selected);
const latest = t => t.samples.at(-1).temp;
const code = t => t.id.toUpperCase();
const incidentKey = t => [t.id, t.status, t.sampledAt].join('|');
const showNotice = str => { $('notice').textContent = str; };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(title, action, primary = false) {
  const node = element('button', title, primary ? 'btn primary' : 'btn');
  node.type = 'button';
  node.onclick = action;
  return node;
}
function pill(status) { return element('span', labels[status], 'pill ' + status); }
function validTrip(t) {
  return t && typeof t.id === 'string' && typeof t.cargo === 'string' && Object.hasOwn(labels, t.status)
    && Array.isArray(t.range) && t.range.length === 2 && t.range.every(Number.isFinite)
    && Number.isFinite(Date.parse(t.sampledAt)) && Array.isArray(t.samples) && t.samples.length > 0
    && t.samples.every(s => Number.isFinite(s.temp) && Number.isFinite(Date.parse(s.at)));
}
function renderFleet() {
  $('count-all').textContent = trips.length;
  $('count-warm').textContent = trips.filter(t => t.status === 'warm' || t.status === 'cold').length;
  $('count-stale').textContent = trips.filter(t => t.status === 'stale').length;
  $('fleet-count').textContent = trips.length;
  $('snapshot').textContent = (online ? 'Carrier sample' : 'Example snapshot') + ' · ' + utc(asOf) + ' UTC';
  $('shipments').replaceChildren(...trips.map(t => {
    const row = element('button', undefined, 'ship-row');
    row.type = 'button';
    row.setAttribute('aria-pressed', String(selected === t.id));
    const top = element('span', undefined, 'ship-row-top');
    top.append(element('span', code(t), 'trip-code'), pill(t.status));
    const bottom = element('span', undefined, 'ship-row-bottom');
    bottom.append(element('small', t.origin + ' → ' + t.destination), element('strong', latest(t).toFixed(1) + '°C'));
    row.append(top, element('b', t.cargo), bottom);
    row.onclick = () => {
      selected = t.id;
      render();
      const active = [...$('shipments').children].find(el => el.getAttribute('aria-pressed') === 'true');
      active?.focus({ preventScroll: true });
      refreshAccess(t.id);
    };
    return row;
  }));
}
function drawChart() {
  const canvas = $('history');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const t = current(), samples = t.samples;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  ctx.scale(ratio, ratio);
  const l = 27, r = w - 12, top = 10, bottom = h - 24;
  const min = Math.floor(Math.min(t.range[0], ...samples.map(s => s.temp)) - 1);
  const max = Math.ceil(Math.max(t.range[1], ...samples.map(s => s.temp)) + 1);
  const y = temp => bottom - (temp - min) / (max - min) * (bottom - top);
  const first = Date.parse(samples[0].at), last = Date.parse(samples.at(-1).at);
  const x = at => last === first ? (l + r) / 2 : l + (Date.parse(at) - first) / (last - first) * (r - l);
  ctx.fillStyle = '#eaf2df';
  ctx.fillRect(l, y(t.range[1]), r - l, y(t.range[0]) - y(t.range[1]));
  ctx.font = '9px ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 3; i++) {
    const temp = Math.round(min + i * (max - min) / 3);
    ctx.strokeStyle = '#d9e0d4';
    ctx.lineWidth = 0.7;
    ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(l, y(temp)); ctx.lineTo(r, y(temp)); ctx.stroke();
    ctx.fillStyle = '#5f6e61';
    ctx.fillText(temp + '°', l - 6, y(temp));
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = '#275743'; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  samples.forEach((s, i) => i === 0 ? ctx.moveTo(x(s.at), y(s.temp)) : ctx.lineTo(x(s.at), y(s.temp)));
  ctx.stroke();
  ctx.beginPath(); ctx.arc(x(samples.at(-1).at), y(latest(t)), 4, 0, 2 * Math.PI); ctx.fillStyle = '#275743'; ctx.fill();
  const marks = [...new Set([0, Math.floor((samples.length - 1) / 2), samples.length - 1])];
  marks.forEach((i, index) => {
    ctx.textAlign = marks.length === 1 ? 'center' : index === 0 ? 'left' : index === marks.length - 1 ? 'right' : 'center';
    ctx.fillStyle = '#69766c'; ctx.fillText(utc(samples[i].at), x(samples[i].at), h - 9);
  });
  canvas.setAttribute('aria-label', t.cargo + ' return-air temperature from ' + samples[0].temp + ' to ' + latest(t) + ' degrees Celsius, last measured at ' + utc(t.sampledAt) + ' UTC.');
}
function assessment(t) {
  if (t.status === 'warm') return 'At ' + utc(t.sampledAt) + ' UTC, the truck reported ' + latest(t).toFixed(1) + '°C, above the ' + t.range[1] + '°C upper limit. Ask the carrier to check the cooling unit.';
  if (t.status === 'cold') return 'At ' + utc(t.sampledAt) + ' UTC, the truck reported ' + latest(t).toFixed(1) + '°C, below the ' + t.range[0] + '°C lower limit. Ask the carrier to check the cooling unit.';
  if (t.status === 'stale') return 'The last reading was at ' + utc(t.sampledAt) + ' UTC. Ask the carrier to check the sensor connection before relying on this temperature.';
  return 'The latest reading is within the agreed range for this shipment.';
}
function render() {
  const t = current();
  renderFleet();
  $('trip-id').textContent = code(t) + ' / ' + t.carrier;
  $('trip-title').textContent = t.cargo;
  $('route').textContent = t.origin + '  →  ' + t.destination;
  $('trip-state').replaceChildren(pill(t.status));
  $('temperature').replaceChildren(document.createTextNode(latest(t).toFixed(1)), element('small', '°C'));
  $('range').textContent = t.range[0] + '–' + t.range[1] + ' °C';
  $('reading-at').textContent = 'Reading ' + utc(t.sampledAt) + ' UTC';
  $('reading-at').dateTime = t.sampledAt;
  const resolution = resolutions.get(incidentKey(t));
  $('assessment').textContent = resolution ? 'Resolution recorded in this session. ' + resolution : assessment(t);
  const actions = $('agent-actions');
  actions.replaceChildren();
  if (t.status !== 'normal') {
    actions.append(button('Review email draft', () => showDraft(t), true));
    actions.append(button(resolution ? 'Edit resolution' : 'Record resolution', () => showResolution(t)));
  }
  renderAccess();
  drawChart();
}
function openDialog(title) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren();
  $('dialog').showModal();
  return $('dialog-body');
}
function input(body, label, value, multiline, type = 'text') {
  const id = 'field-' + body.childElementCount;
  const el = element(multiline ? 'textarea' : 'input');
  el.id = id;
  if (multiline) el.rows = 7;
  else el.type = type;
  el.value = value;
  const caption = element('label', label);
  caption.htmlFor = id;
  body.append(caption, el);
  return el;
}
function draftMessage(t, receipt = access.get(t.id)) {
  const proof = receiptUrl(receipt);
  const receiptLine = proof ? '\n\nTrip payment receipt: ' + proof : '';
  return {
    subject: code(t) + ' · ' + labels[t.status] + ' · ' + t.cargo,
    draft: drafts.get(incidentKey(t)) ?? ('Hello ' + t.carrier + ',\n\nWe are checking the ' + t.cargo.toLowerCase()
      + ' shipment from ' + t.origin + ' to ' + t.destination + '. ' + assessment(t) + receiptLine
      + '\n\nCould you confirm the current conditions and the action taken?\n\nThank you.'),
  };
}
function showDraft(t, receivingDraft) {
  const body = openDialog('Carrier email draft');
  body.append(element('p', 'Review and edit this draft before contacting ' + t.carrier + '.'));
  const message = receivingDraft || draftMessage(t);
  const draftKey = incidentKey(t) + (receivingDraft ? message.subject : '');
  const subj = input(body, 'Subject', message.subject, false);
  const draft = input(body, 'Message', drafts.get(draftKey) ?? message.draft, true);
  draft.addEventListener('input', () => drafts.set(draftKey, draft.value));
  const actions = element('div', undefined, 'row-actions');
  const copy = button('Copy draft', async () => {
    try { await navigator.clipboard.writeText('Subject: ' + subj.value + '\n\n' + draft.value); copy.textContent = 'Copied'; }
    catch { draft.focus(); draft.select(); copy.textContent = 'Select and copy'; }
  }, true);
  actions.append(copy);
  body.append(actions);
}
function showResolution(t) {
  const body = openDialog('Record resolution');
  const note = input(body, 'What did the carrier do?', resolutions.get(incidentKey(t)) || '', true);
  body.append(element('p', 'Saved in this tab for this session.'));
  const actions = element('div', undefined, 'row-actions');
  actions.append(button('Save resolution', () => {
    if (!note.value.trim()) { note.setCustomValidity('Enter a resolution.'); note.reportValidity(); return; }
    resolutions.set(incidentKey(t), note.value.trim());
    try { sessionStorage.setItem('trip-resolutions', JSON.stringify([...resolutions])); }
    catch { /* Browser storage is optional. Keep the note in memory. */ }
    $('dialog').close(); render(); showNotice('Resolution saved.');
  }, true));
  note.oninput = () => note.setCustomValidity('');
  body.append(actions);
}
async function request(path, options = {}) {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(35000), ...options });
  const data = await response.json();
  return { data, ok: response.ok };
}
function receiptUrl(a) {
  try {
    const u = new URL(a.explorerUrl || ('https://explorer.solana.com/tx/' + a.signature + '?cluster=devnet'));
    return u.origin === 'https://explorer.solana.com' && /^\/tx\/[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(u.pathname) && u.searchParams.get('cluster') === 'devnet' ? u.href : null;
  } catch { return null; }
}
function renderAccess() {
  const id = selected, a = access.get(id);
  const actions = $('access-actions');
  actions.replaceChildren();
  let text;
  if (!online) text = 'Preview data. Connect the carrier service to purchase access and verify a Solana receipt.';
  else if (inFlight.has(id)) text = 'Checking trip access…';
  else if (current().accessMode === 'included') {
    text = verified.has(id) ? 'The included carrier history passed the signature check.' : 'This carrier includes signed journey monitoring with freight.';
    actions.append(button('Monitor included shipment', () => askAgent('Monitor ' + id + ' until delivery'), true));
  } else if (a?.status === 'confirmed') {
    text = 'Trip payment confirmed on Solana devnet. ' + (verified.has(id) ? 'All 12 readings passed the carrier signature check.' : 'Verify the signed report to see all 12 readings.');
    const href = receiptUrl(a);
    if (href) {
      const link = element('a', 'View payment receipt ↗', 'btn-link');
      link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer'; actions.append(link);
    }
    if (current().accessMode) actions.append(button('Open journey monitoring', () => askAgent('Monitor ' + id + ' until delivery'), true));
    else if (!verified.has(id)) actions.append(button('Verify signed feed', () => askAgent('Verify the report for ' + id), true));
  } else if (a?.status === 'pending') {
    text = a.message || 'Payment pending. Check the existing receipt before retrying.';
    actions.append(button('Check payment', () => askAgent('Look up the receipt for ' + id)));
  } else if (a?.status === 'unavailable' || a?.status === 'failed') {
    text = a.message || 'Payment status could not be verified.';
    actions.append(button('Check existing receipt', () => askAgent('Look up the receipt for ' + id)));
  } else {
    text = a?.message || 'A devnet payment buys access to this trip’s signed temperature feed.';
    actions.append(button(current().accessMode ? 'Review journey pass' : 'Pay 0.01 test USDC', () => askAgent(current().accessMode ? 'Monitor ' + id + ' until delivery' : 'Buy the report for ' + id), true), button('Check receipt', () => askAgent('Look up the receipt for ' + id)));
  }
  $('access-status').textContent = text;
}
function showReceipt(id, data) {
  // A slow read may have started just before the agent purchased this trip.
  if (access.get(id)?.status === 'confirmed' && data.status === 'locked') return;
  access.set(id, data);
  if (id === selected) renderAccess();
}
async function readReceipt(id) {
  const { data } = await request('/api/access?tripId=' + encodeURIComponent(id));
  if (!data.status || data.status === 'unavailable') throw Error(data.message || 'The payment service returned an unreadable receipt.');
  return data;
}
async function refreshAccess(id) {
  if (!online || inFlight.has(id)) return;
  inFlight.add(id); if (id === selected) renderAccess();
  try {
    showReceipt(id, await readReceipt(id));
  } catch {
    if (access.get(id)?.status !== 'confirmed') showReceipt(id, { status: 'unavailable', message: 'The payment service could not be reached.' });
  } finally {
    inFlight.delete(id);
    if (selected === id) renderAccess();
  }
}
async function buyTrip(id) {
  const { data } = await request('/api/access', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tripId: id }),
  });
  if (!data.status || data.status === 'unavailable') throw Error(data.message || 'The payment outcome is unknown. Check this same receipt.');
  return data;
}
async function loadProof(signature) {
  const { ok, data } = await request('/api/proof?signature=' + encodeURIComponent(signature));
  if (!ok) throw Error(data.message || 'The chain receipt could not be checked.');
  return data;
}
async function verifyFeed(id) {
  const { data, ok } = await request('/api/feed?tripId=' + encodeURIComponent(id));
  if (!ok || !validTrip(data.trip) || data.trip.id !== id || data.simulated !== true) throw Error('The signed feed is unavailable.');
  if (data.publicKey !== carrierPublicKey) throw Error('The report was signed by an unknown carrier key.');
  const bytes = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
  const key = await crypto.subtle.importKey('spki', bytes(carrierPublicKey), 'Ed25519', false, ['verify']);
  const payload = JSON.stringify({ asOf: data.asOf, simulated: true, trip: data.trip });
  const valid = await crypto.subtle.verify('Ed25519', key, bytes(data.signature), new TextEncoder().encode(payload));
  if (!valid) throw Error('The carrier signature failed verification.');
  trips = trips.map(t => t.id === id ? data.trip : t);
  verified.add(id);
  if (selected === id) render();
  return data.trip;
}
async function fetchTrips() {
  const { data, ok } = await request('/api/trips');
  if (!ok || !Array.isArray(data.trips) || !data.trips.length || !data.trips.every(validTrip) || data.simulated !== true) {
    throw Error('The carrier feed could not be loaded.');
  }
  trips = data.trips.map(trip => {
    const previous = trips.find(t => t.id === trip.id);
    if (verified.has(trip.id) && previous?.sampledAt === trip.sampledAt) return previous;
    verified.delete(trip.id);
    return trip;
  });
  if (!trips.some(t => t.id === selected)) selected = trips[0].id;
  asOf = data.asOf; online = true; receiving.load(data.trips); render();
  return trips;
}
function askAgent(text) {
  agentConsole.submit(text);
  document.getElementById(receiving.commandIsCase(text) ? 'receiving-case' : 'agent-console')?.scrollIntoView({ block: 'start' });
}

const runTrip = makeAgentRunner({
  getSelected: current, getTrips: () => trips, fetchTrips,
  receipt: readReceipt, buy: buyTrip, chain: loadProof, verify: verifyFeed, draft: draftMessage,
  onReceipt: showReceipt,
  review: (id, receipt) => reviewReport(trips.find(t => t.id === id), receipt),
  select(id) {
    if (trips.some(t => t.id === id) && selected !== id) { selected = id; render(); }
  },
});
const receiving = mountReceiving({ submit: text => agentConsole.submit(text), runTrip, openDraft: showDraft, getSelected: current });
const liveFleet = mountLiveFleet({ submit: text => agentConsole.submit(text), readReceipt, buy: buyTrip, receiptUrl });
const agentConsole = mountAgentConsole({
  run(text, emit) {
    const live = liveCommand(text);
    if (live) return liveFleet.run(live,emit,text);
    return receiving.commandIsCase(text) ? receiving.investigate(text, emit) : runTrip(text, emit);
  },
  onBusy(value) { receiving.setConsoleBusy(value); liveFleet.setBusy(value); },
});
render();
new ResizeObserver(drawChart).observe($('history'));
try {
  await fetchTrips();
  await refreshAccess(selected);
} catch { receiving.load([]); }
