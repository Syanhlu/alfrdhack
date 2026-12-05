const labels = {attention:'Call dispatch',watch:'Watch',clear:'On track',restricted:'Pass required',unknown:'Unconfirmed'};
const rank = {attention:0,watch:1,clear:2,unknown:3,restricted:4};
const prices = {included:'Included with freight',active:'Journey pass active',available:'Pass available'};
const payTrip = 'PI-072';
const time = value => new Date(value).toLocaleTimeString('en-GB',{timeZone:'UTC'}) + ' UTC';
const stages = {request:'Request journeys',carrier:'Verify carrier',access:'Check journey pass',report:'Build dispatch report'};
const ms = n => n > 0 && n < 1 ? '<1 ms' : Math.round(n).toLocaleString('en-GB') + ' ms';

export async function readBuyerStream(response, onStep) {
  if (!response.ok || !response.body) throw Error('The carrier update is unavailable.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '', result;
  const accept = line => {
    if (!line.trim()) return;
    const frame = JSON.parse(line);
    if (result) throw Error('Unexpected data after the dispatch report.');
    if (frame.type === 'error') throw Error(frame.message || 'Carrier check failed.');
    if (frame.type === 'complete' && Number.isFinite(frame.durationMs)) {result=frame;return;}
    if (frame.type !== 'step' || !Object.hasOwn(stages,frame.step)
      || !['active','done','warning'].includes(frame.state) || !Number.isFinite(frame.elapsedMs)
      || typeof frame.message !== 'string') throw Error('The carrier returned an unreadable update.');
    onStep(frame);
  };
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n'); buffer = lines.pop();
      for (const line of lines) accept(line);
      if (buffer.length > 32000) throw Error('The carrier update is too large.');
    }
    accept(buffer);
    if (!result) throw Error('The carrier disconnected before the report arrived.');
    return result;
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}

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

function recordActivity(kind,title,state,label,lines=[],receipt) {
  const item = element('li'), details = element('details'), summary = element('summary');
  const now = new Date(), clock = element('time',now.toISOString().slice(11,19)), outcome = element('span',label);
  clock.dateTime = now.toISOString(); outcome.className = 'log-state'; outcome.dataset.state=state;
  summary.append(clock,title,outcome); details.append(summary);
  for (const line of lines) details.append(element('p',line));
  if (receipt) details.append(receipt.cloneNode(true));
  item.dataset.kind=kind;item.append(details);
  const log = document.getElementById('buyer-activity-log');
  document.getElementById('buyer-activity-empty').hidden = true;
  log.prepend(item); if (log.children.length>24) log.lastElementChild.remove();
  return details;
}

function roundTracker() {
  const list = document.getElementById('buyer-stages'), status = document.getElementById('buyer-round-status');
  const total = document.getElementById('buyer-duration'), widgets = {};
  for (const [key,label] of Object.entries(stages)) {
    const row = element('li'), state = element('span'), bar = element('progress');
    row.dataset.step = key;state.className = 'stage-state';bar.max = 1;bar.setAttribute('aria-label',label);
    row.append(element('h3',label),state,bar);list.append(row);widgets[key]={row,state,bar};
  }
  let round=0,start,interval,frames;
  function tick() {
    const now=performance.now();
    total.textContent=ms(now-start);
    for (const widget of Object.values(widgets)) {
      if (widget.row.dataset.state==='active') widget.state.textContent='Working · '+ms(now-widget.start);
    }
  }
  return {
    begin() {
      round++;start=performance.now();frames=[];
      status.textContent='Round '+round+' · Checking your journeys';
      for (const {row,state,bar} of Object.values(widgets)) {row.dataset.state='waiting';row.removeAttribute('title');state.textContent='Waiting';bar.value=0;}
      tick();interval=setInterval(tick,150);
    },
    step(frame) {
      const w=widgets[frame.step]; w.row.dataset.state=frame.state;
      if (frame.state==='active') {w.start=performance.now();w.bar.removeAttribute('value');tick();}
      else {
        w.bar.value=1; w.state.textContent=(frame.state==='warning'?'Check needed':'Done')+' · '+ms(frame.durationMs ?? frame.elapsedMs);
      }
      w.row.title=frame.message;
      frames.push('+'+ms(frame.elapsedMs)+' · '+frame.message+(frame.durationMs===undefined?'':' ('+ms(frame.durationMs)+')'));
    },
    end(result,error) {
      clearInterval(interval);const took=ms(performance.now()-start);total.textContent=took;
      const warning=Object.values(widgets).some(w=>w.row.dataset.state==='warning');
      const calls=result?.journeys.filter(trip=>trip.status==='attention').length || 0;
      if (error) for (const w of Object.values(widgets)) {
        if (w.row.dataset.state==='active') {w.row.dataset.state='error';w.state.textContent='Interrupted';w.bar.value=0;}
      }
      const outcome=error?'Interrupted':warning?'Needs review':calls?'Dispatch call needed':'Complete';
      status.textContent='Round '+round+' · '+outcome;
      if (error) frames.push(error.message);
      else frames.push('Carrier processing '+ms(result.durationMs)+' · '+result.journeys.length+' dispatch summaries');
      frames.push('Buyer round trip '+took+' · Read only · 0 USDC sent');
      recordActivity('scan','Journey update '+round,error||calls?'error':warning?'warning':'done',outcome+' · '+took,frames);
    }
  };
}

function mount() {
  const el = id => document.getElementById(id);
  const list = el('journey-list'), answer = el('buyer-answer'), dialog = el('receiving-review');
  const tracker=roundTracker();
  let journeys = [], asOf, query = '', loading = false, timer;

  function showReport() {
    if (!query) return;
    const report = dispatchReport(query, journeys);
    answer.replaceChildren(element('h3', report.title));
    if (report.message) {answer.append(element('p',report.message));return report;}
    const rows = element('ul');
    for (const trip of report.rows) {
      const row = element('li');
      row.append(element('strong',trip.tripId),badge(trip.status),element('p',trip.action));
      rows.append(row);
    }
    answer.append(rows,element('small','Carrier update · ' + time(asOf)));
    return report;
  }
  function ask(question) {
    query = question.trim();
    el('buyer-question').value = query;
    const started=performance.now(), report=showReport();
    if (report) recordActivity('report','Dispatch report',report.rows?'done':'warning',ms(performance.now()-started),[query,report.title,'Carrier update '+time(asOf)+' · 0 USDC sent']);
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
    clearTimeout(timer); loading = true; tracker.begin();
    try {
      const response = await fetch('/api/buyer',{cache:'no-store',headers:{Accept:'application/x-ndjson'},signal:AbortSignal.timeout(30000)});
      const data = await readBuyerStream(response,frame=>tracker.step(frame));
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
      tracker.end(data);
    } catch (error) {
      tracker.end(null,error);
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
  async function addNetworkFee(entry,receipt) {
    const fee=element('p','Checking the transaction’s network fee…');entry.append(fee);
    try {
      const params=new URLSearchParams({signature:receipt.signature,tripId:payTrip});
      const res=await fetch('/api/proof?'+params,{cache:'no-store',signal:AbortSignal.timeout(15000)});
      const proof=await res.json();
      if (!res.ok || proof.status!=='finalized' || !Number.isSafeInteger(proof.feeLamports) || proof.feeLamports<0) throw Error();
      fee.textContent='Transaction fee · '+proof.feeLamports.toLocaleString('en-GB')+' lamports on Solana devnet';
    } catch {fee.textContent='Network fee unavailable. Check the transaction on Solana Explorer.';}
  }
  async function checkPass(purchase = false) {
    if (paymentBusy) return;
    paymentBusy = true;
    const started=performance.now();
    if (purchase) recordActivity('payment','Journey payment approved','active','0.01 devnet USDC',['Truck 72 · Buyer instructed the wallet to pay the carrier.']);
    else recordActivity('pass','Pass review opened','active','Read only',['Truck 72 · Checking the original receipt.']);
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
        const newTransfer=purchase && r.reused===false;
        const entry=recordActivity(newTransfer?'payment':'pass',newTransfer?'Journey payment confirmed':'Existing journey receipt','done','0.01 devnet USDC · '+ms(performance.now()-started),
          ['Truck 72 · '+(newTransfer?'0.01 devnet USDC paid':'Original payment 0.01 devnet USDC · 0 USDC charged this review'),'Buyer wallet · '+r.payer,'Seller wallet · '+r.recipient],link);
        void addNetworkFee(entry,r);
        void refresh();
      } else if (r.status === 'locked' && !uncertain && journeys.some(j => j.tripId === 'TRK-072' && j.status === 'restricted' && j.access === 'available')) {
        details.replaceChildren(element('p','Pay the carrier once for its dispatch report through delivery.'),fields);
        recordActivity('pass','Journey pass available','done',ms(performance.now()-started),['Truck 72 · 0.01 devnet USDC quoted · 0 USDC sent']);
        confirm.textContent = 'Approve 0.01 devnet USDC'; confirm.hidden = false; confirm.onclick = () => checkPass(true);
      } else {
        if (r.status === 'pending') uncertain = true;
        details.replaceChildren(element('p',r.status === 'failed' ? 'Payment failed. Contact the carrier to review the original transfer.' : 'Access is awaiting confirmation. Check this receipt again.'),fields);
        recordActivity(purchase?'payment':'pass','Journey receipt check',r.status==='failed'?'error':'warning',ms(performance.now()-started),[details.firstChild.textContent]);
      }
    } catch {
      details.replaceChildren(element('p',uncertain ? 'The transfer outcome is unknown. Reopen the pass to check the same receipt.' : 'The journey receipt is unavailable. Try again shortly.'));
      recordActivity(purchase?'payment':'pass','Journey receipt unavailable','warning',ms(performance.now()-started),[details.firstChild.textContent]);
    } finally {paymentBusy = false;el('review-pass').disabled = false;}
  }
  el('review-pass').onclick = () => {dialog.showModal();el('review-cancel').focus();void checkPass();};
  el('review-cancel').onclick = () => dialog.close();
}
if (typeof document !== 'undefined') mount();
