const passId = 'PI-072';
const steps = ['fleet-selected','sent','received','sensors-read','response-ready','verified','logged'];
const nodes = ['agent','carrier','carrier','carrier','carrier','agent','report'];
const stageLabels = ['Fleet selected','Request sent to the Pi','Pi received request','Pi read its sensors','Pi signed its reply','Agent verified and parsed reply','Pi acknowledged agent log'];
const moneyAddress = value => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const clock = at => new Date(at).toISOString().slice(11,19);
const el = id => document.getElementById(id);
const text = (tag,value) => Object.assign(document.createElement(tag),{textContent:value});

export function liveCommand(input) {
  const value = String(input).trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
  if (/^(?:please )?(?:(?:request|read|check|scan|show|refresh|get|poll) (?:me )?(?:the |my )?(?:live )?(?:strawberry )?(?:fleet(?: readings| temperatures| sensors| status)?|all (?:the )?trucks)|(?:request|read|show|get) (?:the )?live readings|fleet|live fleet)$/.test(value)) return 'fleet';
  if (/^(?:please )?(?:(?:review|open|use|refresh) (?:the )?(?:live )?(?:truck 72|trk-072|pi-072) (?:pass|history)|(?:monitor|check) (?:live (?:truck 72|trk-072)|pi-072))$/.test(value)) return 'journey';
  return null;
}

function readingValid(row) {
  return row && ['TRK-071','TRK-072'].includes(row.tripId) && Number.isFinite(row.temp)
    && validTime(row.at) && ['open','closed'].includes(row.door);
}

export async function streamFleet(view, onStep, fetcher=fetch) {
  const response = await fetcher('/api/live-fleet', {
    method:'POST', headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},
    body:JSON.stringify({view}), cache:'no-store', signal:AbortSignal.timeout(45000),
  });
  if (!response.ok) {
    let problem;
    try { problem = (await response.json()).message; } catch { /* Non-JSON gateway response. */ }
    throw Error(problem || 'The fleet service is unavailable. Try the request again.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('The carrier returned an empty stream.');
  const decoder = new TextDecoder();
  let pending = '', requestId, next = 0, result;
  function accept(line) {
    if (!line.trim()) return;
    const frame = JSON.parse(line);
    if (result || !frame || typeof frame.requestId !== 'string' || frame.requestId.length === 0 || frame.requestId.length > 96
        || (requestId && requestId !== frame.requestId)) throw Error('The events could not be matched to one fleet request.');
    requestId = frame.requestId;
    if (frame.type === 'error') throw Error(typeof frame.message === 'string' ? frame.message : 'The fleet request stopped.');
    if (frame.type === 'step') {
      if (frame.step !== steps[next] || !validTime(frame.at)) throw Error('The carrier workflow returned an invalid event sequence.');
      next++; onStep(frame); return;
    }
    const ids = view === 'journey' ? ['TRK-072'] : ['TRK-071','TRK-072'];
    if (frame.type !== 'complete' || next !== steps.length || frame.source !== 'strawberry-pi'
        || frame.verified !== true || frame.simulated !== true || !validTime(frame.loggedAt) || !moneyAddress(frame.settlementWallet)
        || !Array.isArray(frame.readings) || frame.readings.length !== ids.length
        || !frame.readings.every(readingValid) || !ids.every(id => frame.readings.some(row => row.tripId === id))) {
      throw Error('The fleet response was incomplete or unverified.');
    }
    if (view === 'journey' && (frame.historyMode !== 'simulated-reconstruction' || !Array.isArray(frame.history) || !frame.history.length
        || !frame.history.every(row => row.tripId === 'TRK-072' && readingValid(row)))) throw Error('The monitoring response has no valid truck history.');
    result = frame;
  }
  try {
    for (;;) {
      const {value,done} = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value,{stream:true});
      const lines = pending.split('\n'); pending = lines.pop();
      for (const line of lines) accept(line);
      if (pending.length > 64000) throw Error('The carrier response exceeded the expected size.');
      if (done) break;
    }
    if (pending) accept(pending);
    if (!result) throw Error('The connection ended before the agent confirmed its log.');
    return result;
  } catch (e) { await reader.cancel().catch(() => {}); throw e; }
  finally { reader.releaseLock(); }
}

function reviewPass(receipt) {
  const dialog = el('receiving-review');
  if (dialog.open) return Promise.resolve(false);
  const purchased = receipt.status === 'confirmed';
  el('review-heading').textContent = 'Review live truck 72 pass';
  const copy = el('review-details');
  copy.replaceChildren(text('strong','TRK-072 · Strawberry carrier on Raspberry Pi'),
    text('p', purchased ? 'The buyer paid 0.01 test USDC for this pass. Due now: 0 test USDC.' : 'Due now: 0.01 test USDC on Solana devnet.'),
    text('p','The Pi reconstructs the last 40 seconds of simulated temperature and door readings for truck 72. Request more updates using the same pass.'));
  for (const [description,address] of [['Wholesaler’s payer wallet',receipt.payer],['Pi carrier’s receiving wallet',receipt.recipient]]) {
    const field = text('p',address); field.className = 'wallet-address'; copy.append(text('strong',description),field);
  }
  el('review-confirm').textContent = purchased ? 'Use existing pass' : 'Approve 0.01 test USDC';
  el('review-confirm').onclick = () => dialog.close('approved');
  el('review-cancel').onclick = () => dialog.close('cancel');
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close',()=>resolve(dialog.returnValue === 'approved'),{once:true});
    dialog.showModal(); el('review-cancel').focus();
  });
}

export function mountLiveFleet({submit,readReceipt,buy,receiptUrl}) {
  const scan = el('live-scan'), monitor = el('live-monitor'), state = el('live-state');
  const trail = new Map([...el('live-steps').children].map(row=>[row.dataset.stage,row]));
  let checking = false, paid = false;
  try { checking = sessionStorage.getItem('cold-relay-pi-pass-pending') === '1'; } catch { /* Optional tab recovery. */ }
  const notify = (message, status='ready') => { state.textContent = message; state.dataset.state = status; };
  const setChecking = value => {
    checking = value;
    try { sessionStorage.setItem('cold-relay-pi-pass-pending', value ? '1' : '0'); } catch { /* Keep in memory. */ }
  };
  function refreshLabel() {
    monitor.textContent = checking ? 'Recheck truck 72 payment' : paid ? 'Refresh truck 72 history' : 'Review truck 72 pass';
  }
  function wallets(info) {
    if (!moneyAddress(info.payer) || !moneyAddress(info.recipient) || info.payer === info.recipient) return false;
    el('live-payer').textContent=info.payer; el('live-recipient').textContent=info.recipient;
    el('live-wallets').hidden = false; return true;
  }
  async function pass(emit) {
    notify('Checking the truck 72 journey receipt…');
    emit({node:'wallet',phase:'start',label:'Checking the Pi carrier pass',at:Date.now()});
    let receipt = await readReceipt(passId);
    if (receipt.tripId !== passId || receipt.price !== '0.01' || receipt.network !== 'devnet'
        || receipt.currency !== 'USDC' || !wallets(receipt)) throw Error('The configured carrier and price could not be verified.');
    if (receipt.status === 'locked' && checking) throw Error('Waiting for the original payment. Recheck this receipt before monitoring.');
    if (receipt.status === 'pending') setChecking(true);
    if (receipt.status === 'locked' || (receipt.status === 'confirmed' && !paid && !checking)) {
      notify('Review the payer, carrier and amount before continuing.');
      if (!await reviewPass(receipt)) {
        emit({node:'wallet',phase:'done',label:'Pass review cancelled',at:Date.now()}); return false;
      }
      if (receipt.status === 'locked') {
        setChecking(true); notify('Submitting one 0.01 test-USDC payment…');
        emit({node:'wallet',phase:'start',label:'Submitting the approved carrier payment',at:Date.now()});
        receipt = await buy(passId);
      }
    }
    if (receipt.status !== 'confirmed') throw Error(receipt.message || 'The wallet has not confirmed this pass. Recheck the receipt.');
    if (receipt.tripId !== passId || !receiptUrl(receipt)) throw Error('The journey receipt could not be matched to this carrier.');
    paid = true; setChecking(false);
    const link = el('live-receipt'); link.href=receiptUrl(receipt); link.target='_blank'; link.rel='noopener noreferrer'; link.hidden=false;
    emit({node:'wallet',phase:'done',label:'Truck 72 pass available',explorerUrl:link.href,at:Date.now()});
    return true;
  }
  function resetTrace() {
    for (const row of trail.values()) { delete row.dataset.state; row.querySelector('time')?.remove(); row.removeAttribute('title'); }
    el('live-request-id').textContent = '';
  }
  function mark(name,at,detail) {
    const row = trail.get(name);
    row.dataset.state='done'; row.title = detail || '';
    const time = text('time',clock(at)+' UTC'); time.dateTime = at; row.append(time);
  }
  function renderResult(result) {
    const group = el('live-readings'); group.replaceChildren();
    for (const reading of result.readings) {
      const row = text('div',''); row.className = 'live-reading';
      row.append(text('b',reading.tripId),text('strong',reading.temp.toFixed(1)+'°C'),
        text('small', 'Door '+reading.door+' · '+clock(reading.at)+' UTC'));
      group.append(row);
    }
    if (result.history?.length) {
      const details = text('details',''); details.className = 'live-history';
      details.append(text('summary','Last 40 seconds · '+result.history.length+' reconstructed readings'));
      const list = text('ul','');
      for (const reading of result.history) list.append(text('li',clock(reading.at)+' UTC · '+reading.temp.toFixed(1)+'°C · door '+reading.door));
      details.append(list); group.append(details);
    }
    const list = el('live-log'), row = text('li','');
    row.append(text('strong',clock(result.loggedAt)+' UTC · '),text('span',result.summary || result.readings.length+' verified readings logged.'),' ',text('small',result.requestId));
    list.prepend(row); while(list.children.length>10) list.lastElementChild.remove();
    list.parentElement.hidden=false;
  }
  async function run(view,emit) {
    let started = false, awaiting;
    try {
      if (view === 'journey' && !await pass(emit)) {
        notify('Review cancelled. No payment submitted.'); return {message:state.textContent,liveFleet:true};
      }
      resetTrace(); started=true;
      const now=new Date().toISOString(); mark('request',now,'Request received by the browser');
      el('live-readings').replaceChildren(text('p','Awaiting this request’s signed readings…'));
      awaiting='fleet-selected'; trail.get(awaiting).dataset.state='active';
      notify('Sending your request to the fleet agent…');
      emit({node:'agent',phase:'start',label:'Requesting live strawberry readings',at:Date.now()});
      const result=await streamFleet(view,frame=>{
        const i=steps.indexOf(frame.step);
        mark(frame.step,frame.at,frame.detail);
        awaiting=steps[i+1]; if(awaiting) trail.get(awaiting).dataset.state='active';
        el('live-request-id').textContent='Request '+frame.requestId;
        notify(stageLabels[i]+'.');
        emit({node:nodes[i],phase:'done',label:stageLabels[i],detail:frame.detail,at:Date.parse(frame.at)});
      });
      renderResult(result);
      notify('Loop complete. '+result.readings.length+' signed '+(result.readings.length===1?'reading':'readings')+' verified and logged on the Pi.');
      return {message:state.textContent,liveFleet:true};
    } catch(e) {
      if(started) {
        if(awaiting) trail.get(awaiting).dataset.state='error';
        el('live-readings').replaceChildren(text('p','No verified readings from this request.'));
      }
      notify(e?.message || 'The fleet request could not be completed.','error');
      emit({node:'agent',phase:'error',label:'Fleet request stopped',detail:state.textContent,at:Date.now()});
      return {message:state.textContent,liveFleet:true};
    } finally { refreshLabel(); }
  }
  scan.onclick = () => submit('Request fleet readings'); monitor.onclick = () => submit('Open live truck 72 pass');
  refreshLabel();
  fetch('/api/live-fleet',{cache:'no-store',signal:AbortSignal.timeout(10000)}).then(async r=>{if(r.ok) wallets(await r.json());}).catch(()=>{});
  return {run,setBusy(value) { scan.disabled=monitor.disabled=value; }};
}
