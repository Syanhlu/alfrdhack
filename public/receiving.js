import { assessReceiving } from './receiving-decision.js';

const includedId = 'TRK-071';
const paidId = 'TRK-072';
const compareCommand = 'Which strawberry load should we inspect first?';
const retryCommand = 'Recheck the receiving reports';
const freeCommand = 'Read the included strawberry history';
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
  details.replaceChildren(node('strong', trip.id + ' · ' + trip.cargo),
    node('p', 'Payer: produce wholesaler’s demo wallet. Recipient: ' + trip.carrier + ' via the demo carrier wallet.'),
    node('p', paid ? 'Due now: 0 test USDC. The agent found an existing receipt for the 0.01 test-USDC report.'
      : 'Due now: 0.01 test USDC on Solana devnet for this trip’s signed history. The network fee is separate from the report price.'),
    node('p', 'Includes the temperature history' + (trip.accessMode ? ' and door readings.' : '.') + ' Reopening a purchased report carries no additional data charge.'));
  const confirm = el('review-confirm');
  confirm.textContent = paid ? 'Verify existing purchase' : 'Approve 0.01 test USDC';
  el('review-cancel').onclick = () => dialog.close('cancel');
  confirm.onclick = () => dialog.close('approved');
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'approved'), { once: true });
    dialog.showModal();
    el('review-cancel').focus();
  });
}

function loadRow(trip) {
  const row = node('article', '', 'receiving-load');
  const temperature = node('strong', '', 'load-temp');
  temperature.append(node('span', 'Trailer air', 'load-air'), document.createTextNode(trip.samples.at(-1).temp.toFixed(1) + '°C'));
  row.append(node('h3', trip.id + ' · ' + trip.origin, 'load-id'), temperature,
    node('p', 'ETA ' + clock(trip.eta) + ' UTC · ' + trip.carrier, 'load-route'),
    node('small', trip.accessMode === 'included' ? 'History included with freight' : 'Signed history · 0.01 test USDC', 'load-access'));
  return row;
}

function historyView(trip) {
  const item = node('article', '', 'evidence-item');
  const samples = trip.samples;
  const open = samples.filter(s => s.door === 'open');
  item.append(node('h3', trip.id + ' · ' + trip.origin),
    node('p', samples.length + ' signed readings · ' + clock(samples[0].at) + '–' + clock(samples.at(-1).at) + ' UTC'));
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

export function mountReceiving({ submit, runTrip, openDraft }) {
  const status = el('receiving-status'), actions = el('receiving-actions'), outcome = el('receiving-outcome');
  let previews = [], free, paid, decision, explorerUrl, retryOnly = false, busy = false, consoleBusy = false, assigned = false;
  const commandIsCase = text => [freeCommand.toLowerCase(), retryCommand.toLowerCase()].includes(text.toLowerCase())
    || /^(?:which (?:strawberry )?(?:truck|load|delivery|arrival) should (?:we|i) inspect first|compare (?:the |both )?(?:strawberry )?(?:arrivals|loads|histories)|review (?:the )?inspection priority)[?.!]?$/i.test(text.trim());

  function drawActions() {
    actions.replaceChildren();
    if (previews.length !== 2 || decision) return;
    const compare = button(retryOnly ? 'case-retry' : 'case-compare',
      retryOnly ? 'Recheck existing receipt' : 'Compare carrier histories',
      () => submit(retryOnly ? retryCommand : compareCommand), true);
    compare.disabled = busy || consoleBusy; actions.append(compare);
    if (!free) { const b = button('case-included', 'Open included history', () => submit(freeCommand)); b.disabled = busy || consoleBusy; actions.append(b); }
  }
  function showReports() {
    el('receiving-evidence').replaceChildren(...[free, paid].filter(Boolean).map(historyView));
  }
  function drawOutcome() {
    outcome.replaceChildren();
    if (!decision) return;
    const trip = [free, paid].find(t => t.id === decision.priorityId);
    const title = node('h3', assigned ? 'Bay 1 assigned to ' + trip.id : 'Inspect ' + trip.id + ' first');
    outcome.append(title, node('p', trip.id + ': ' + decision.reason), node('p', decision.otherId + ': ' + decision.otherReason),
      node('p', decision.action + ' Confirm fruit condition at receiving.'));
    if (explorerUrl) {
      const a = node('a', 'View the verified Solana receipt ↗'); a.href = explorerUrl; a.target = '_blank'; a.rel = 'noopener noreferrer'; outcome.append(a);
    }
    const group = node('div', '', 'row-actions');
    if (!assigned) group.append(button('case-assign', 'Assign first inspection to ' + trip.id, () => {
      assigned = true;
      try { sessionStorage.setItem('receiving-bay', JSON.stringify([trip.id, trip.sampledAt, explorerUrl])); } catch { /* Assignment lasts for this view. */ }
      status.textContent = 'Bay 1 assigned in this demo. Contact the carrier before the truck arrives.'; drawOutcome();
      el('case-draft')?.focus();
    }, true));
    group.append(button('case-draft', 'Draft carrier message', () => openDraft(trip, {
      subject: trip.id + ' · ' + (assigned ? 'First inspection on arrival' : 'Cooling check before arrival'),
      draft: 'Hello ' + trip.carrier + ',\n\nWe are receiving your strawberries at ' + trip.destination + ' at ' + clock(trip.eta) + ' UTC. ' + decision.reason
        + ' Could dispatch check the cooling unit and confirm the latest reading before arrival? '
        + (assigned ? 'We have assigned the first inspection bay.' : 'Our receiving team is reviewing the inspection order.')
        + '\n\n' + (explorerUrl ? 'Trip payment receipt: ' + explorerUrl : ''),
    })));
    outcome.append(group);
  }
  function load(trips) {
    previews = [includedId, paidId].map(id => trips.find(t => t.id === id)).filter(Boolean);
    if (previews.length !== 2) { status.textContent = 'Arrival previews unavailable. Refresh to reconnect to the carrier service.'; drawActions(); return; }
    el('receiving-loads').replaceChildren(...previews.map(loadRow));
    if (!free && !busy) {
      const [a, b] = previews.map(trip => trip.samples.at(-1));
      status.textContent = a.at === b.at && a.temp === b.temp
        ? 'Both trailers read ' + a.temp.toFixed(1) + '°C at ' + clock(a.at) + ' UTC. Which should the team inspect first?'
        : 'Compare the carrier histories before choosing the first inspection.';
    }
    drawActions();
  }

  async function investigate(command, emit) {
    if (busy || previews.length !== 2) return { message: 'The receiving case is unavailable. Refresh the carrier previews.' };
    busy = true; drawActions();
    const tell = message => { status.textContent = message; };
    const trace = event => { emit(event); if (event.phase === 'start' || event.phase === 'error') tell(event.label + (event.detail ? ' · ' + event.detail : '')); };
    try {
      if (!free) {
        const result = await runTrip('Verify the report for truck 71', trace);
        if (!result.verifiedTrip) { tell(result.message); return result; }
        free = result.verifiedTrip; showReports();
      }
      if (command.toLowerCase() === freeCommand.toLowerCase()) {
        const message = 'Included carrier history verified. The second truck’s recent history is still needed to compare the loads.';
        tell(message); return { message };
      }
      const readOnly = retryOnly || command.toLowerCase() === retryCommand.toLowerCase();
      const answer = await runTrip((readOnly ? 'Verify' : 'Buy') + ' the report for truck 72', trace);
      if (!answer.verifiedTrip) {
        retryOnly = readOnly || answer.recheck === true;
        tell(answer.message); return answer;
      }
      paid = answer.verifiedTrip; explorerUrl = answer.explorerUrl;
      showReports(); decision = assessReceiving(free, paid);
      if (!decision) {
        const message = 'The signed histories cannot establish inspection priority. Ask the carriers for fresh, complete readings.';
        tell(message); return { message, explorerUrl };
      }
      try { assigned = sessionStorage.getItem('receiving-bay') === JSON.stringify([decision.priorityId, paid.sampledAt, explorerUrl]); } catch { /* No stored assignment. */ }
      tell(assigned ? 'Bay 1 assignment restored for these verified reports.' : 'Both histories verified. The receiving manager can now choose the first inspection.');
      drawOutcome();
      trace({ node: 'agent', phase: 'done', label: 'Compared the two signed histories', detail: decision.action, at: Date.now() });
      return { message: decision.action + ' ' + decision.reason, explorerUrl };
    } finally { busy = false; drawActions(); }
  }
  return { load, commandIsCase, investigate, setConsoleBusy(value) { consoleBusy = value; drawActions(); } };
}
