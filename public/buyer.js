const labels = {attention:'Call dispatch',watch:'Watch',clear:'On track',restricted:'Pass required',unknown:'Unconfirmed'};
const rank = {attention:0,watch:1,clear:2,unknown:3,restricted:4};
const prices = {included:'Included with freight',active:'Journey pass active',available:'Pass available'};
const payTrip = 'PI-072';
const time = value => new Date(value).toLocaleTimeString('en-GB',{timeZone:'UTC'}) + ' UTC';

export function dispatchReport(question, journeys) {
  if (/temperatures?|readings?|sensor|degrees?|latitude|longitude|\bgps\b|\bdoor\b/i.test(question)) {
    return {title:'The carrier keeps the sensor readings.',message:'Ask which delivery needs attention, or compare the dispatch status of your trucks.'};
  }
  const selected = [...question.matchAll(/\b(?:TRK[- ]?)?(\d{1,3})\b/gi)]
    .filter(match => !/^\s*(?:min|hour|sec)/i.test(question.slice(match.index + match[0].length)))
    .map(match => 'TRK-' + match[1].padStart(3,'0'));
  if (selected.some(id => !journeys.some(j => j.tripId === id))) return {title:'Journey unavailable',message:'Choose a truck listed in your incoming journeys.'};
  if (!selected.length && !/priority|first|dispatch|deliver|journey|truck|status|arriv|call|watch|fleet|attention/i.test(question)) {
    return {title:'Ask about your deliveries',message:'Try “Which truck should I call first?” or enter a truck number.'};
  }
  const rows = journeys.filter(j => !selected.length || selected.includes(j.tripId)).sort((a,b) => rank[a.status]-rank[b.status]);
  if (!rows.length) return {title:'Waiting for journey updates',message:'The carrier has not supplied a dispatch status yet.'};
  const lead = rows[0];
  let title = rows.length === 1 ? lead.tripId + ' · ' + labels[lead.status] : 'Journey comparison';
  if (lead.status === 'attention') title = 'Call dispatch about ' + lead.tripId;
  else if (lead.status === 'watch') title = 'Keep an eye on ' + lead.tripId;
  else if (rows.every(j => j.status === 'clear')) title = 'Your selected deliveries are on track';
  return {title,rows};
}

function element(tag, value) {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  return el;
}

function badge(status) {
  const span = element('span', labels[status] || labels.unknown);
  span.className = 'buyer-status'; span.dataset.status = status;
  return span;
}

function mount() {
  const el = id => document.getElementById(id);
  const list = el('journey-list'), answer = el('buyer-answer'), dialog = el('receiving-review');
  let journeys = [], asOf, query = '', loading = false, timer;

  function showReport() {
    if (!query) return;
    const report = dispatchReport(query, journeys);
    answer.replaceChildren(element('h3', report.title));
    if (report.message) {answer.append(element('p',report.message));return;}
    const rows = element('ul');
    for (const trip of report.rows) {
      const row = element('li');
      row.append(element('strong',trip.tripId),badge(trip.status),element('p',trip.action));
      rows.append(row);
    }
    answer.append(rows,element('small','Carrier update · ' + time(asOf)));
  }
  function ask(question) {
    query = question.trim();
    el('buyer-question').value = query;
    showReport();
  }
  function renderList() {
    const focused = list.contains(document.activeElement) && document.activeElement.dataset.trip;
    const rows = journeys.map(trip => {
      const name = element('span'), row = element('button'), item = element('li');
      name.className = 'journey-name';
      name.append(element('strong',trip.tripId),element('small',trip.from + ' → ' + trip.to));
      const access = prices[trip.access];
      if (access && trip.status !== 'unknown') name.append(element('em',access));
      row.type = 'button'; row.className = 'journey-row'; row.dataset.trip = trip.tripId;
      row.append(name,badge(trip.status));
      item.append(row); return item;
    });
    list.replaceChildren(...rows);
    if (focused) [...list.querySelectorAll('button')].find(b => b.dataset.trip === focused)?.focus({preventScroll:true});
  }
  async function refresh() {
    if (loading || document.hidden) return;
    clearTimeout(timer); loading = true;
    try {
      const response = await fetch('/api/buyer',{cache:'no-store',signal:AbortSignal.timeout(18000)});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data.journeys) || !Number.isFinite(Date.parse(data.asOf))) throw Error();
      const changed = JSON.stringify(journeys) !== JSON.stringify(data.journeys);
      journeys = data.journeys; asOf = data.asOf;
      el('buyer-sync').textContent = 'Carrier update · ' + time(asOf); el('buyer-sync').dataset.state = 'live';
      el('journey-total').textContent = journeys.length + (journeys.length === 1 ? ' journey' : ' journeys');
      el('journey-empty').hidden = journeys.length > 0; el('journey-empty').textContent = 'No incoming journeys.';
      if (changed) renderList();
      for (const id of ['run-report','report-priorities']) el(id).disabled = !journeys.length;
      const paid = journeys.find(j => j.tripId === 'TRK-072');
      el('pass-status').textContent = paid?.status === 'unknown' ? 'The carrier is checking journey access.' :
        paid?.access === 'active' ? 'Active for this journey. Your dispatch report is included.' :
        paid?.access === 'available' ? 'One carrier report for this journey · 0.01 devnet USDC.' : 'Check access to the carrier’s dispatch report.';
      if (changed) showReport();
    } catch {
      journeys = []; list.replaceChildren(); answer.replaceChildren();
      el('buyer-sync').textContent = 'Carrier unavailable · Reconnecting'; el('buyer-sync').dataset.state = 'offline';
      el('journey-empty').hidden = false; el('journey-empty').textContent = 'Waiting for a fresh carrier update.';
      el('journey-total').textContent = ''; el('run-report').disabled = el('report-priorities').disabled = true;
      el('pass-status').textContent = 'Journey status is currently unavailable.';
    } finally {loading = false; if (!document.hidden) timer = setTimeout(refresh,6000);}
  }
  list.onclick = event => {
    const row = event.target.closest('button[data-trip]');
    if (!row) return;
    ask('Review ' + row.dataset.trip);
    answer.scrollIntoView({block:'nearest'});
  };
  el('buyer-report-form').onsubmit = event => {event.preventDefault();ask(el('buyer-question').value);};
  el('report-priorities').onclick = () => ask('Which delivery should dispatch call first?');
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if (!document.hidden) void refresh();});
  void refresh();

  const confirm = el('review-confirm'), details = el('review-details');
  let uncertain = false, paymentBusy = false;
  async function checkPass(purchase = false) {
    if (paymentBusy) return;
    paymentBusy = true;
    confirm.hidden = true; el('review-pass').disabled = true;
    details.replaceChildren(element('p', purchase ? 'Submitting your approved payment…' : 'Checking the journey receipt…'));
    try {
      if (purchase) uncertain = true;
      const response = await fetch(purchase ? '/api/access' : '/api/access?tripId=PI-072',
        {cache:'no-store',signal:AbortSignal.timeout(30000),...(purchase ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tripId:payTrip})} : {})});
      const r = await response.json();
      if (r.tripId !== payTrip || r.currency !== 'USDC' || r.network !== 'devnet' || r.price !== '0.01'
        || ![r.payer,r.recipient].every(a => typeof a === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) || r.payer === r.recipient) throw Error();
      const fields = element('dl');
      for (const [label,value] of [['Buyer wallet',r.payer],['Seller wallet',r.recipient]]) fields.append(element('dt',label),element('dd',value));
      const viewReceipt = r.status === 'confirmed' && typeof r.signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(r.signature);
      if (r.status === 'confirmed' && !viewReceipt) throw Error();
      if (viewReceipt) {
        uncertain = false;
        const link = element('a','View payment on Solana Explorer ↗');
        link.href = 'https://explorer.solana.com/tx/' + r.signature + '?cluster=devnet';link.target = '_blank';link.rel = 'noopener noreferrer';
        details.replaceChildren(element('p','The buyer has already paid 0.01 devnet USDC for this journey.'),fields,link);
        void refresh();
      } else if (r.status === 'locked' && !uncertain && journeys.some(j => j.tripId === 'TRK-072' && j.status === 'restricted' && j.access === 'available')) {
        details.replaceChildren(element('p','Pay the carrier once for its dispatch report through delivery.'),fields);
        confirm.textContent = 'Approve 0.01 devnet USDC'; confirm.hidden = false; confirm.onclick = () => checkPass(true);
      } else {
        if (r.status === 'pending') uncertain = true;
        details.replaceChildren(element('p',r.status === 'failed' ? 'Payment failed. Contact the carrier to review the original transfer.' : 'Access is awaiting confirmation. Check this receipt again.'),fields);
      }
    } catch {
      details.replaceChildren(element('p',uncertain ? 'The transfer outcome is unknown. Reopen the pass to check the same receipt.' : 'The journey receipt is unavailable. Try again shortly.'));
    } finally {paymentBusy = false;el('review-pass').disabled = false;}
  }
  el('review-pass').onclick = () => {dialog.showModal();el('review-cancel').focus();void checkPass();};
  el('review-cancel').onclick = () => dialog.close();
}
if (typeof document !== 'undefined') mount();
