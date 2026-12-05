import { assessReceiving } from './receiving-decision.js';
import { mountJourneyVerifier } from './journey-verifier.js';

const includedId = 'TRK-071';
const paidId = 'TRK-072';
const compareCommand = 'Monitor truck 72 until delivery';
const retryCommand = 'Recheck the monitoring receipt';
const freeCommand = 'Monitor truck 71 until delivery';
const dateTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const clock = value => dateTime.format(new Date(value));
const el = id => document.getElementById(id);
function node(tag, text, cls) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}
function button(id, label, handler, primary = false) {
  const item = node('button', label, primary ? 'btn primary' : 'btn');
  item.type = 'button'; item.id = id; item.addEventListener('click', handler);
  return item;
}

export function reviewReport(trip, receipt) {
  const dialog = el('receiving-review');
  if (!trip || dialog.open) return Promise.resolve(false);
  const paid = receipt.status === 'confirmed';
  const details = el('review-details');
  const journey = Boolean(trip.accessMode);
  el('review-heading').textContent = journey ? 'Review journey monitoring' : 'Review report access';
  details.replaceChildren(node('strong', trip.id + ' · ' + trip.cargo),
    node('p', 'Your wholesaler’s demo wallet pays ' + trip.carrier + ' through the demo carrier wallet.'),
    node('p', paid ? 'Due now: 0 test USDC. We’ll reuse the existing 0.01 test-USDC purchase.'
      : 'Due now: 0.01 test USDC on Solana devnet. The network fee is separate.'),
    node('p', journey ? 'One approval covers the signed history and new temperature and door readings through delivery at '
      + clock(trip.eta) + ' UTC. Later updates carry no additional charge.'
      : 'Includes the signed temperature history for this trip. You can reopen it using the same receipt.'));
  const confirm = el('review-confirm');
  confirm.textContent = paid ? (journey ? 'Use existing journey pass' : 'Verify existing purchase') : 'Approve 0.01 test USDC';
  el('review-cancel').onclick = () => dialog.close('cancel');
  confirm.onclick = () => dialog.close('approved');
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'approved'), { once: true });
    dialog.showModal();
    el('review-cancel').focus();
  });
}

function loadRow(trip, sample = trip.samples.at(-1), delivered = false) {
  const row = node('article', '', 'receiving-load');
  const temperature = node('strong', '', 'load-temp');
  if (sample.temp >= trip.range[0] && sample.temp <= trip.range[1]) temperature.classList.add('in-range');
  temperature.append(node('span', 'Trailer air', 'load-air'), document.createTextNode(sample.temp.toFixed(1) + '°C'));
  row.append(node('h3', trip.id + ' · ' + trip.origin, 'load-id'), temperature,
    node('p', (delivered ? 'Delivered ' : 'ETA ') + clock(trip.eta) + ' UTC · ' + trip.carrier, 'load-route'),
    node('small', trip.accessMode === 'included' ? 'Monitoring included with freight' : 'Journey pass · 0.01 test USDC', 'load-access'));
  return row;
}

function historyView(trip) {
  const item = node('article', '', 'evidence-item');
  const samples = trip.samples;
  const open = samples.filter(s => s.door === 'open');
  item.append(node('h3', trip.id + ' · ' + trip.origin),
    node('p', samples.length + ' initial readings · ' + clock(samples[0].at) + '–' + clock(samples.at(-1).at) + ' UTC'));
  const canvas = node('canvas');
  canvas.width = 540; canvas.height = 115;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Return-air temperature history in Celsius. Measurements and door states are listed below.');
  const ctx = canvas.getContext('2d');
  const left = 40, right = 510;
  const x = at => left + (Date.parse(at) - Date.parse(samples[0].at)) / (Date.parse(samples.at(-1).at) - Date.parse(samples[0].at)) * (right - left);
  const y = temp => 86 - (temp - 2) * 10; // Both arrivals share the same temperature scale.
  ctx.font = '17px sans-serif'; ctx.fillStyle = '#405749'; ctx.textAlign = 'right';
  for (const tick of [2, 6, 10]) {
    ctx.fillText(tick + '°', left - 8, y(tick) + 4);
    ctx.strokeStyle = tick === 6 ? '#a17b4d' : '#cdd5c9';
    ctx.setLineDash(tick === 6 ? [4, 4] : []); ctx.beginPath(); ctx.moveTo(left, y(tick)); ctx.lineTo(right, y(tick)); ctx.stroke();
  }
  ctx.strokeStyle = '#235341'; ctx.setLineDash([]); ctx.lineWidth = 2.5; ctx.beginPath();
  samples.forEach((s, i) => i ? ctx.lineTo(x(s.at), y(s.temp)) : ctx.moveTo(x(s.at), y(s.temp))); ctx.stroke();
  for (const s of open) { ctx.fillStyle = '#a84a16'; ctx.beginPath(); ctx.arc(x(s.at), y(s.temp), 4, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#405749'; ctx.textAlign = 'left'; ctx.fillText(clock(samples[0].at), left, 109);
  ctx.textAlign = 'right'; ctx.fillText(clock(samples.at(-1).at), right, 109);
  item.append(canvas, node('p', open.length ? 'Door recorded open at ' + open.map(s => clock(s.at)).join(', ') + ' UTC.' : 'Door recorded closed at every sample.'));
  const details = node('details'); details.append(node('summary', 'Read the signed measurements'));
  const table = node('table'); const thead = table.createTHead(); const header = thead.insertRow();
  for (const title of ['Time (UTC)', 'Return air', 'Door']) { const th = node('th', title); th.scope = 'col'; header.append(th); }
  const body = table.createTBody();
  for (const s of samples) { const r = body.insertRow(); for (const v of [clock(s.at), s.temp.toFixed(1) + '°C', s.door]) r.insertCell().textContent = v; }
  details.append(table); item.append(details);
  return item;
}

export function journeyCommand(input, selectedId) {
  const text = input.trim().replace(/\s+/g, ' ').replace(/[?.!]$/, '').toLowerCase();
  if (text === retryCommand.toLowerCase()) return 'retry';
  if (/^(?:which (?:strawberry )?(?:truck|load|delivery|arrival) should (?:we|i) inspect first|compare (?:the |both )?(?:strawberry )?(?:arrivals|loads|histories)|review (?:the )?inspection priority)$/.test(text)) return 'paid';
  if (text === freeCommand.toLowerCase() || text === 'read the included strawberry history') return 'free';
  const match = /^(?:please )?monitor (?:the )?(?:(?:truck|trk|trip|shipment)[ #-]*0*(71|72)|(this|selected)(?: truck| shipment| trip)?) until delivery$/.exec(text);
  if (!match) return null;
  const id = match[1] ? 'TRK-0' + match[1] : selectedId;
  return id === includedId ? 'free' : id === paidId ? 'paid' : null;
}

export function mountReceiving({ submit, runTrip, openDraft, getSelected }) {
  const status = el('receiving-status'), actions = el('receiving-actions'), outcome = el('receiving-outcome');
  const verifier = mountJourneyVerifier(el('journey-verification'));
  const watching = new Set();
  let previews = [], free, paid, decision, explorerUrl, retryOnly = false;
  let stage = 0, busy = false, consoleBusy = false, assigned = false;


  function showLoads() {
    el('receiving-loads').replaceChildren(...previews.map(trip =>
      loadRow(trip, watching.has(trip.id) ? verifier.latest(trip.id) : undefined, stage === 2 && watching.has(trip.id))));
  }
  function drawActions() {
    actions.replaceChildren();
    if (previews.length !== 2 || stage === 2) return;
    if (!watching.has(paidId)) {
      const label = retryOnly ? 'Recheck existing receipt' : paid ? 'Reconnect paid monitoring' : 'Monitor this shipment until delivery';
      actions.append(button(retryOnly ? 'case-retry' : 'case-compare', label, () => submit(retryOnly ? retryCommand : compareCommand), true));
    }
    if (!watching.has(includedId)) {
      actions.append(button('case-included', 'Monitor included shipment', () => submit(freeCommand)));
    }
    if (watching.size) {
      actions.append(button('case-next', stage === 0 ? 'Advance replay to 12:09' : 'Advance replay to delivery', advanceReplay, watching.has(paidId)));
    }
    for (const item of actions.children) item.disabled = busy || consoleBusy;
  }
  function showReports() {
    el('receiving-evidence').replaceChildren(...[free, paid].filter(Boolean).map(historyView));
  }
  function setClock(at) {
    const headerClock = el('journey-clock');
    headerClock.dateTime = at;
    headerClock.textContent = '5 Dec 2026 · ' + clock(at) + ' UTC';
  }
  async function advanceReplay() {
    if (busy || consoleBusy || stage === 2) return;
    busy = true; drawActions();
    status.textContent = 'Receiving the next signed carrier readings…';
    try {
      const ok = await (stage === 0 ? verifier.advance() : verifier.deliver());
      if (!ok) { status.textContent = 'Some signed readings are unavailable. Retry this replay step using the same pass.'; return; }
      stage++;
      const latest = [...watching].map(id => verifier.latest(id)).filter(Boolean).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
      if (latest) setClock(latest.at);
      showLoads();
      if (stage === 2) {
        el('bay-heading').textContent = 'Journey complete';
        status.textContent = 'Delivery recorded in the replay. Monitoring has ended. You can now verify the trip record.';
      } else {
        el('bay-heading').textContent = watching.has(paidId) ? 'Monitoring en route' : 'Monitor TRK-072';
        status.textContent = '12:09 UTC · New readings received. ' + (watching.has(paidId)
          ? 'TRK-072 is six minutes from delivery. Check the latest readings before it reaches the bay.'
          : 'TRK-071’s updates are included with freight.');
      }
      drawOutcome();
    } catch { status.textContent = 'The next readings could not be loaded. Retry this step using the same pass.'; }
    finally {
      busy = false; drawActions();
      (el('case-next') || el('proof-verify'))?.focus({ preventScroll: true });
    }
  }
  function drawOutcome() {
    outcome.replaceChildren();
    if (!decision) return;
    const trip = [free, paid].find(t => t.id === decision.priorityId);
    const delivered = stage === 2;
    const title = assigned ? 'Bay 1 assigned to ' + trip.id : (delivered ? 'Inspect ' + trip.id + ' first' : 'Cooling alert en route · ' + trip.id);
    const heading = node('h3', title); heading.tabIndex = -1;
    outcome.append(heading, node('p', '12:00 UTC · ' + decision.reason),
      node('p', decision.otherId + ' was also at 7.8°C. ' + decision.otherReason),
      node('p', delivered ? 'The receiving team can now inspect the fruit and check the delivery record.'
        : 'Ask dispatch to check the refrigeration unit before the ' + clock(trip.eta) + ' arrival. Give this load the first inspection bay.'));
    if (explorerUrl) {
      const a = node('a', 'View the journey payment ↗'); a.href = explorerUrl; a.target = '_blank'; a.rel = 'noopener noreferrer'; outcome.append(a);
    }
    const group = node('div', '', 'row-actions');
    if (!delivered) group.append(button('case-draft', 'Draft dispatch message', () => openDraft(trip, {
      subject: trip.id + ' · Cooling check before ' + clock(trip.eta) + ' UTC',
      draft: 'Hello ' + trip.carrier + ',\n\nAt 12:00 UTC we reviewed your strawberry shipment to ' + trip.destination + '. '
        + decision.reason + ' Could dispatch ask the driver to check the refrigeration unit and confirm the next reading before arrival?'
        + (assigned ? ' We have reserved the first inspection bay.' : '') + '\n\nJourney payment receipt: ' + explorerUrl,
    }), true));
    if (!assigned) group.append(button('case-assign', 'Assign first inspection to ' + trip.id, () => {
      assigned = true;
      try { sessionStorage.setItem('receiving-bay', JSON.stringify([trip.id, trip.sampledAt, explorerUrl])); } catch { /* Local assignment still applies. */ }
      status.textContent = 'Bay 1 assigned to ' + trip.id + ' for inspection ' + (delivered ? 'at receiving.' : 'on arrival.');
      drawOutcome(); (el('case-draft') || outcome.querySelector('h3'))?.focus({ preventScroll: true });
    }, delivered));
    outcome.append(group);
  }
  function load(trips) {
    previews = [includedId, paidId].map(id => trips.find(t => t.id === id)).filter(Boolean);
    if (previews.length !== 2) { status.textContent = 'Arrival previews unavailable. Refresh to reconnect to the carrier service.'; drawActions(); return; }
    showLoads();
    if (!free && !busy) {
      const [a, b] = previews.map(trip => trip.samples.at(-1));
      status.textContent = a.at === b.at && a.temp === b.temp
        ? 'Both trailers read ' + a.temp.toFixed(1) + '°C at ' + clock(a.at) + ' UTC. Follow the Fenland load through delivery at ' + clock(previews[1].eta) + '.'
        : 'Follow the carrier readings before choosing the first inspection.';
    }
    drawActions();
  }

  async function investigate(command, emit) {
    if (busy || previews.length !== 2) return { message: 'The receiving case is unavailable. Refresh the carrier previews.' };
    if (stage === 2) return { message: 'This replay has reached delivery. The trip records are available for verification.' };
    busy = true; drawActions();
    const tell = message => { status.textContent = message; };
    const trace = event => { emit(event); if (event.phase === 'start' || event.phase === 'error') tell(event.label + (event.detail ? ' · ' + event.detail : '')); };
    try {
      if (!free) {
        const result = await runTrip('Verify the report for truck 71', trace);
        if (!result.verifiedTrip) { tell(result.message); return result; }
        free = result.verifiedTrip; showReports();
      }
      const mode = journeyCommand(command, getSelected()?.id);
      if (mode !== 'free' && !paid) {
        const readOnly = retryOnly || mode === 'retry';
        const answer = await runTrip((readOnly ? 'Verify' : 'Buy') + ' the report for truck 72', trace);
        if (!answer.verifiedTrip) { retryOnly = readOnly || answer.recheck === true; tell(answer.message); return answer; }
        paid = answer.verifiedTrip; explorerUrl = answer.explorerUrl; retryOnly = false; showReports();
      }
      trace({node:'carrier',phase:'start',label:'Opening signed journey batches',detail:'Checking the carrier signature before adding readings.',at:Date.now()});
      const monitor = mode === 'free' && !watching.has(paidId) ? [free] : [free, paid];
      const signed = await verifier.start(monitor) && (stage === 0 || await verifier.advance());
      if (!signed) {
        if (!watching.has(includedId)) free = undefined;
        if (paid && !watching.has(paidId)) { paid = undefined; retryOnly = true; }
        showReports();
        const message = 'The signed journey record could not be confirmed. Recheck the readings using the same pass.';
        tell(message); trace({node:'carrier',phase:'error',label:'Waiting for complete carrier batches',detail:message,at:Date.now()});
        return { message, explorerUrl };
      }
      for (const trip of monitor) watching.add(trip.id);
      trace({node:'carrier',phase:'done',label:'Journey monitoring active',detail:'The same access covers subsequent readings through delivery.',at:Date.now()});
      showLoads();
      if (!watching.has(paidId)) {
        const message = 'TRK-071 monitoring is active until 12:10 UTC, included with freight. Advance the replay to receive its next readings.';
        tell(message); return { message };
      }
      decision = assessReceiving(free, paid);
      if (!decision) {
        const message = 'The signed histories cannot establish inspection priority. Ask the carriers for fresh, complete readings.';
        tell(message); return { message, explorerUrl };
      }
      try { assigned = sessionStorage.getItem('receiving-bay') === JSON.stringify([decision.priorityId, paid.sampledAt, explorerUrl]); } catch { /* No stored assignment. */ }
      el('bay-heading').textContent = 'Monitoring en route';
      tell('Monitoring active. Both trucks are still on the road. ' + (stage === 0 ? 'TRK-072 is due in 15 minutes.' : 'TRK-072 is due in six minutes.'));
      drawOutcome();
      trace({ node: 'agent', phase: 'done', label: 'Flagged closed-door warming en route', detail: decision.action, at: Date.now() });
      return { message: decision.action + ' ' + decision.reason, explorerUrl };
    } finally { busy = false; drawActions(); }
  }
  return { load, commandIsCase: text => Boolean(journeyCommand(text, getSelected()?.id)), investigate, setConsoleBusy(value) { consoleBusy = value; drawActions(); } };
}
