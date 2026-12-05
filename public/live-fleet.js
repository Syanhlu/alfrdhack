import { fleetRoutes } from './fleet-routes.mjs';
import { startFleetWatch } from './fleet-watch.js';

const fleetIds = fleetRoutes.map(route => route.id);
const passId = 'PI-072';
const stageInfo = {
  'fleet-selected':['Fleet selected','agent'],
  sent:['Agent → strawberry Pi','carrier'],
  received:['Pi accepted request','carrier'],
  'sensor-request':['Pi → sensor','carrier'],
  'sensor-reply':['Sensor → Pi','carrier'],
  'sensors-read':['Sensor sweep complete','carrier'],
  'response-ready':['Signed response → agent','carrier'],
  verified:['Agent verified and parsed readings','agent'],
  logged:['Agent log saved on Pi','report'],
};
const ms = value => Math.round(value).toLocaleString('en-GB') + ' ms';
const moneyAddress = value => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const clock = at => new Date(at).toISOString().slice(11,23);
const el = id => document.getElementById(id);
const text = (tag,value) => Object.assign(document.createElement(tag),{textContent:value});

export function liveCommand(input) {
  const value = String(input).trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
  if (/^(?:please )?(?:(?:request|read|check|scan|show|refresh|get|poll) (?:me )?(?:the |my )?(?:live )?(?:strawberry )?(?:fleet(?: readings| temperatures| sensors| status)?|all (?:the )?trucks)|(?:request|read|show|get) (?:the )?live readings|fleet|live fleet)$/.test(value)) return 'fleet';
  if (/^(?:please )?(?:(?:review|open|use|refresh) (?:the )?(?:live )?(?:truck 72|trk-072|pi-072) (?:pass|history)|(?:monitor|check) (?:live (?:truck 72|trk-072)|pi-072))$/.test(value)) return 'journey';
  return null;
}

function readingValid(row) {
  return row && Number.isFinite(row.temp)
    && validTime(row.at) && ['open','closed'].includes(row.door)
    && Number.isFinite(row.position?.lat) && Math.abs(row.position.lat)<=90
    && Number.isFinite(row.position?.lon) && Math.abs(row.position.lon)<=180;
}

export async function streamFleet(view, onStep, fetcher=fetch) {
  const response = await fetcher('/api/live-fleet', {
    method:'POST', headers:{'Content-Type':'application/json',Accept:'application/x-ndjson; version=3'},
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
  const expected = new Set(view === 'journey' ? ['TRK-072'] : fleetIds);
  const started = new Set(), replied = new Set();
  const steps = ['fleet-selected','sent','received','sensors-read','response-ready','verified','logged'];
  let pending = '', requestId, next = 0, result;
  function accept(line) {
    if (!line.trim()) return;
    if (line.length > 64000) throw Error('The carrier response exceeded the expected size.');
    const frame = JSON.parse(line);
    if (result || !frame || typeof frame.requestId !== 'string' || frame.requestId.length === 0 || frame.requestId.length > 96
        || (requestId && requestId !== frame.requestId)) throw Error('The events could not be matched to one fleet request.');
    requestId = frame.requestId;
    if (frame.type === 'error') throw Error(typeof frame.message === 'string' ? frame.message : 'The fleet request stopped.');
    if (frame.type === 'step') {
      const {step,tripId} = frame;
      if (!validTime(frame.at) || !Number.isFinite(frame.durationMs) || frame.durationMs < 0) {
        throw Error('The carrier workflow returned an invalid event sequence.');
      }
      if (step === 'sensor-request' || step === 'sensor-reply') {
        const start = step === 'sensor-request';
        if (steps[next] !== 'sensors-read' || !expected.has(tripId)
            || (start ? started.has(tripId) : !started.has(tripId) || replied.has(tripId))) {
          throw Error('The carrier workflow returned an invalid sensor sequence.');
        }
        (start ? started : replied).add(tripId);
      } else {
        if (step !== steps[next] || (step === 'sensors-read' && replied.size !== expected.size)) {
          throw Error('The carrier workflow returned an invalid event sequence.');
        }
        next++;
      }
      onStep(frame); return;
    }
    if (frame.type !== 'complete' || next !== steps.length || frame.source !== 'strawberry-pi'
        || frame.verified !== true || frame.simulated !== true || !validTime(frame.loggedAt) || !moneyAddress(frame.settlementWallet)
        || !Array.isArray(frame.readings) || frame.readings.length !== expected.size
        || !frame.readings.every(row => readingValid(row) && expected.has(row.tripId))
        || new Set(frame.readings.map(row=>row.tripId)).size !== expected.size) {
      throw Error('The fleet response was incomplete or unverified.');
    }
    if (view === 'journey' && (frame.historyMode !== 'simulated-reconstruction' || !Array.isArray(frame.history) || !frame.history.length
        || !frame.history.every(row => readingValid(row) && row.tripId === 'TRK-072'))) throw Error('The monitoring response has no valid truck history.');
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

function fleetSweep(trace) {
  const total=fleetIds.length, polls=new Map();
  const row=trace.begin('sensor-polls','Pi polling truck sensors');
  const details=text('details',''), summary=text('summary','Inspect individual sensor calls');
  details.className='sensor-calls';
  const calls=text('div',''); calls.className='sensor-call-list';
  details.append(summary,calls);
  const bar=text('progress',''); bar.max=total; bar.value=0;
  bar.setAttribute('aria-label','Truck sensors that have replied');
  row.desc.after(bar,details);

  function poll(frame) {
    if (frame.step==='sensor-request') {
      const item=text('details',''); item.className='sensor-call'; item.dataset.trip=frame.tripId;
      const head=text('summary',''), id=text('b',frame.tripId), time=text('span','Polling…');
      head.append(id,time);
      const request=text('p','Pi → '+frame.sensorId+' · '+clock(frame.at)+' UTC · '+ms(frame.durationMs));
      request.dataset.stage='sensor-request';
      const message=text('code',frame.message || ''); message.className='step-message';
      item.append(head,request,message); calls.append(item);
      polls.set(frame.tripId,{item,time});
    } else {
      const call=polls.get(frame.tripId);
      const reply=text('p','Sensor → Pi · '+clock(frame.at)+' UTC · '+ms(frame.durationMs));
      reply.dataset.stage='sensor-reply';
      call.time.textContent=ms(frame.durationMs);
      call.sample=text('code','Awaiting signed reading.'); call.sample.className='step-message';
      call.item.append(reply,call.sample);
      bar.value++;
    }
    const pending=polls.size-bar.value;
    row.desc.textContent=bar.value+' of '+total+' replied · '+pending+' in progress';
    return row.desc.textContent;
  }
  function signed(readings) {
    for (const reading of readings) {
      const call=polls.get(reading.tripId);
      call.sample.textContent=JSON.stringify(reading);
    }
  }
  function finish(frame) {
    row.row.dataset.stage='sensors-read'; row.heading.textContent=stageInfo['sensors-read'][0];
    row.desc.textContent=total+' of '+total+' sensors replied. Individual calls overlap.';
    trace.finish(row,frame.durationMs,frame.at);
  }
  return {poll,signed,finish};
}

export function mountLiveFleet({submit,readReceipt,buy,receiptUrl}) {
  const scan = el('live-scan'), monitor = el('live-monitor'), state = el('live-state');
  const watch = el('live-watch'), watchStatus = el('live-watch-status');
  const rows = el('live-steps');
  let running = false;
  let consoleBusy = false, stopWatch, watchPoll, watchState;
  let checking = false, paid = false;
  try { checking = sessionStorage.getItem('cold-relay-pi-pass-pending') === '1'; } catch { /* Optional tab recovery. */ }
  const notify = (message, status='ready') => {
    if (state.textContent!==message) state.textContent=message;
    state.dataset.state=status;
  };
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
  function makeTrace(view, command) {
    const runStart = performance.now();
    let active, approvalMs = 0, gatewayMs;
    rows.replaceChildren();
    el('trace-idle').hidden = true; el('trace-overview').hidden = false;
    el('trace-transfer').hidden = true; el('trace-receipt').hidden = true;
    el('live-request-id').textContent = '';
    const payment = (amount, note) => {
      el('trace-amount').textContent = amount;
      el('trace-payment-state').textContent = note;
    };
    payment('0 test USDC', view === 'fleet' ? 'Free fleet snapshot' : 'Checking buyer’s existing pass');
    function update() {
      const now = performance.now();
      el('trace-total').textContent = ms(now-runStart);
      const notes = [];
      if (approvalMs) notes.push('Includes '+ms(approvalMs)+' in buyer review');
      if (gatewayMs !== undefined) notes.push(ms(gatewayMs)+' at the gateway');
      el('trace-time-note').textContent = notes.length ? notes.join(' · ') : 'From your request';
      if (active) active.stat.textContent = ms(now-active.start);
    }
    function begin(stage, label, detail='', message='', options={}) {
      const row = text('li','');
      row.dataset.stage=stage; row.dataset.state='active';
      if (options.tripId) row.dataset.trip=options.tripId;
      const body=text('div',''); body.className='step-body';
      const heading=text('b',label), desc=text('p',detail); desc.className='step-detail';
      const msg=text('code',message); msg.className='step-message'; msg.hidden=!message;
      body.append(heading,desc,msg);
      const stats=text('div',''); stats.className='step-stat';
      const stat=text('span','0 ms'); stat.className='step-time';
      const time=text('time',''); stats.append(stat,time); row.append(body,stats); rows.append(row);
      active={row,heading,stat,time,desc,msg,start:performance.now()};
      return active;
    }
    function finish(item, duration, at=new Date().toISOString(), state='done') {
      const actual = duration ?? (performance.now()-item.start);
      item.row.dataset.state=state; item.stat.textContent=ms(actual);
      item.time.dateTime=at; item.time.textContent=clock(at)+' UTC';
      if (active===item) active=undefined;
      return actual;
    }
    function reference(receipt) {
      if (typeof receipt?.memo === 'string' && receipt.memo) {
        el('trace-provider-ref').textContent=receipt.memo;
        el('trace-transfer').hidden=false;
      }
      const href=receiptUrl(receipt);
      if (href && receipt.signature) {
        const a=el('trace-receipt'); a.href=href; a.hidden=false;
      }
    }
    const request = begin('request','Request received','Your command',command); finish(request);
    update();
    const timer=setInterval(update,100);
    return {begin,finish,payment,reference,
      approval(duration){approvalMs=duration;},
      stop(error, serverDuration){
        if (error && !active) begin('stopped','Request stopped',error);
        if (active) {if (error) active.desc.textContent=error; finish(active,undefined,undefined,error?'error':'done');}
        if (Number.isFinite(serverDuration)) gatewayMs=serverDuration;
        clearInterval(timer); update();
      },
    };
  }
  async function pass(emit,trace) {
    notify('Checking the truck 72 journey receipt…');
    const check=trace.begin('wallet-check','Check journey pass','Read the buyer’s current access and recipient.');
    emit({node:'wallet',phase:'start',label:'Checking the Pi carrier pass',at:Date.now()});
    let receipt = await readReceipt(passId);
    if (receipt.tripId !== passId || receipt.price !== '0.01' || receipt.network !== 'devnet'
        || receipt.currency !== 'USDC' || !wallets(receipt)) throw Error('The configured carrier and price could not be verified.');
    trace.finish(check); trace.reference(receipt);
    if (receipt.status === 'locked' && checking) throw Error('Waiting for the original payment. Recheck its receipt.');
    if (receipt.status === 'pending') {setChecking(true); trace.payment('Unconfirmed','Checking the earlier payment');}
    if (receipt.status === 'confirmed') trace.payment('0 test USDC','Existing pass · originally 0.01 test USDC');
    if (receipt.status === 'locked' || (receipt.status === 'confirmed' && !paid && !checking)) {
      notify('Review the payer, carrier and amount before continuing.');
      const review=trace.begin('approval','Buyer review',receipt.status==='locked'?'Approve a 0.01 test USDC payment.':'Approve access using the existing pass.');
      const approved=await reviewPass(receipt); trace.approval(trace.finish(review));
      if (!approved) {
        review.desc.textContent='Review cancelled. No transfer submitted.';
        trace.payment('0 test USDC','Cancelled before sending a payment');
        emit({node:'wallet',phase:'done',label:'Pass review cancelled',at:Date.now()}); return false;
      }
      if (receipt.status === 'locked') {
        setChecking(true); notify('Submitting one 0.01 test-USDC payment…');
        const send=trace.begin('payment','Buyer wallet → carrier wallet','Requesting 0.01 test USDC via SDP.',receipt.memo || '');
        trace.payment('Unconfirmed','0.01 test USDC requested');
        emit({node:'wallet',phase:'start',label:'Submitting the approved carrier payment',at:Date.now()});
        receipt = await buy(passId); trace.reference(receipt);
        if (receipt.status === 'failed') trace.payment('0 test USDC','The attempted transfer failed');
        if (receipt.status === 'confirmed') {
          trace.payment(receipt.reused?'0 test USDC':'0.01 test USDC',receipt.reused?'Existing pass · originally 0.01 test USDC':'Paid to the strawberry carrier on devnet');
          send.desc.textContent = receipt.reused ? 'Existing receipt returned. No new payment.' : '0.01 test USDC sent. Transfer receipt received.';
          trace.finish(send);
        }
      }
    }
    if (receipt.status !== 'confirmed') throw Error(receipt.message || 'The wallet has not confirmed this pass. Recheck the receipt.');
    if (receipt.tripId !== passId || !receiptUrl(receipt)) throw Error('The journey receipt could not be matched to this carrier.');
    paid = true; setChecking(false);
    const link = el('live-receipt'); link.href=receiptUrl(receipt); link.target='_blank'; link.rel='noopener noreferrer'; link.hidden=false;
    emit({node:'wallet',phase:'done',label:'Truck 72 pass available',explorerUrl:link.href,at:Date.now()});
    return true;
  }
  function renderResult(result) {
    const group = el('live-readings');
    let list=group;
    if (result.readings.length>1) {
      const readings=result.readings;
      const out=readings.filter(reading=>reading.temp>6 || reading.temp<0).length;
      list=group.querySelector('.live-reading-list');
      if (!list) {
        const summary=text('p',''); summary.className='live-result-summary';
        summary.append(text('strong',readings.length+' trucks verified'),text('span',''));
        list=text('div',''); list.className='live-reading-list'; list.tabIndex=0;
        list.setAttribute('role','region'); list.setAttribute('aria-label','All verified truck readings');
        group.replaceChildren(summary,list);
      }
      group.querySelector('.live-result-summary span').textContent=out+' outside the 0–6°C demo range';
    } else group.replaceChildren();
    const existing = new Map(Array.from(list.children, row => [row.dataset.trip,row]));
    for (const reading of result.readings) {
      let row = existing.get(reading.tripId);
      if (!row) {
        row=text('div',''); row.className='live-reading'; row.dataset.trip=reading.tripId;
        const link=text('a',reading.tripId); link.href='#fleet-map';
        link.setAttribute('aria-label','Show '+reading.tripId+' on the fleet map');
        link.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('fleet-select',{detail:reading.tripId})));
        row.append(link,text('strong',''),text('small','')); list.append(row);
      }
      row.querySelector('strong').textContent=reading.temp.toFixed(1)+'°C';
      row.querySelector('small').textContent='Door '+reading.door+' · '+clock(reading.at)+' UTC';
    }
    window.dispatchEvent(new CustomEvent('fleet-readings',{detail:result.readings}));
    if (result.history?.length) {
      const details = text('details',''); details.className = 'live-history';
      details.append(text('summary','Last 40 seconds · '+result.history.length+' reconstructed readings'));
      const list = text('ul','');
      for (const reading of result.history) list.append(text('li',clock(reading.at)+' UTC · '+reading.temp.toFixed(1)+'°C · door '+reading.door));
      details.append(list); group.append(details);
    }
    const log = el('live-log'), row = text('li','');
    row.append(text('strong',clock(result.loggedAt)+' UTC · '),text('span',result.summary || result.readings.length+' verified readings logged.'),' ',text('small',result.requestId));
    log.prepend(row); while(log.children.length>10) log.lastElementChild.remove();
    log.parentElement.hidden=false;
  }
  async function runOnce(view, emit, command, automatic=false) {
    if (running) return {message:'A fleet request is already running.',liveFleet:true};
    running=true;
    const trace=makeTrace(view,command || (view==='fleet'?'Request fleet readings':'Open live truck 72 pass'));
    let waiting, sent, gateway, failure, sweep;
    const sensorRows=new Map();
    const progress=text('p','Awaiting this request’s signed readings…');
    const keepReadings = automatic && el('live-readings').querySelector('.live-reading-list');
    if (!keepReadings) el('live-readings').replaceChildren(progress);
    try {
      if (view === 'journey' && !await pass(emit,trace)) {
        el('live-readings').replaceChildren(text('p','The sensor request was cancelled.'));
        notify('Review cancelled. No payment submitted.'); return {message:state.textContent,liveFleet:true};
      }
      if (!automatic) notify('Sending your request to the fleet agent…');
      emit({node:'agent',phase:'start',label:'Requesting live strawberry readings',at:Date.now()});
      waiting=trace.begin('gateway','Browser → fleet agent',view==='journey'?'Request history and check the journey pass on devnet.':'Request the free fleet snapshot.',JSON.stringify({view}));
      const result=await streamFleet(view,frame=>{
        const [label,node]=stageInfo[frame.step];
        const title=label+(frame.tripId?' · '+frame.tripId:'');
        if (frame.step==='received' && sent && Number.isFinite(frame.transitMs)) {
          sent.desc.textContent='Message to Pi · round trip to first acknowledgement.';
          trace.finish(sent,frame.transitMs,sent.time.dateTime);
        }
        if (waiting && frame.step==='fleet-selected') {
          if (Number.isFinite(frame.accessDurationMs)) {
            waiting.desc.textContent='Includes '+ms(frame.accessDurationMs)+' for the gateway to match the paid receipt and finalized Solana balances.';
          }
          trace.finish(waiting); waiting=undefined;
        }
        if (view==='fleet' && (frame.step==='sensor-request' || frame.step==='sensor-reply')) {
          if (!sweep) {
            sweep=fleetSweep(trace);
            if (!automatic) notify('The Pi is polling '+fleetIds.length+' truck sensors.');
            emit({node:'carrier',phase:'start',label:'Polling '+fleetIds.length+' truck sensors',at:Date.parse(frame.at)});
          }
          progress.textContent=sweep.poll(frame);
          return;
        }
        if (sweep && frame.step==='sensors-read') {
          sweep.finish(frame);
          emit({node,phase:'done',label,detail:frame.detail,at:Date.parse(frame.at)});
          return;
        }
        const row = frame.step==='sensor-reply' && waiting ? waiting :
          trace.begin(frame.step,title,frame.detail || '',frame.message || '',{tripId:frame.tripId});
        if (row===waiting) {
          row.heading.textContent=title; row.desc.textContent='Reply received. Awaiting signature verification.';
          row.msg.textContent=''; row.msg.hidden=true; waiting=undefined;
        }
        if (view==='fleet' && frame.step==='fleet-selected') row.desc.textContent=fleetIds.length+' trucks selected · '+fleetIds[0]+' through '+fleetIds.at(-1)+'.';
        if (frame.sensorId) row.desc.textContent+=' Device '+frame.sensorId+'.';
        if (frame.step==='sensors-read') row.desc.textContent='Total Pi sensor sweep, including the individual calls above.';
        trace.finish(row,frame.durationMs,frame.at);
        if(frame.step==='sent') sent=row;
        if(frame.step==='sensor-reply') sensorRows.set(frame.tripId,row);
        el('live-request-id').textContent='Request '+frame.requestId;
        if (!automatic) notify(title+'.');
        emit({node,phase:'done',label:title,detail:frame.detail,at:Date.parse(frame.at)});
        if(frame.step==='sensor-request') {
          waiting=trace.begin('sensor-reply','Awaiting sensor reply · '+frame.tripId,'Simulated device call in progress.', '',{tripId:frame.tripId});
        }
      });
      gateway=result.gatewayDurationMs;
      sweep?.signed(result.readings);
      for (const reading of result.readings) {
        const row=sensorRows.get(reading.tripId);
        if (row) {
          row.desc.textContent='Verified '+reading.temp.toFixed(1)+'°C · door '+reading.door+'.';
          row.msg.textContent=JSON.stringify(reading); row.msg.hidden=false;
        }
      }
      renderResult(result);
      notify('Loop complete. '+result.readings.length+' signed '+(result.readings.length===1?'reading':'readings')+' verified and logged on the Pi.');
      return {message:state.textContent,liveFleet:true,loggedAt:result.loggedAt};
    } catch(e) {
      failure=e?.message || 'The fleet request could not be completed.';
      if (!keepReadings) el('live-readings').replaceChildren(text('p','No verified readings from this request.'));
      notify(failure,'error'); emit({node:'agent',phase:'error',label:'Fleet request stopped',detail:failure,at:Date.now()});
      return {message:state.textContent,liveFleet:true};
    } finally {trace.stop(failure,gateway); running=false; refreshLabel();}
  }
  function refreshControls() {
    scan.disabled=monitor.disabled=consoleBusy;
    watch.disabled=watchState?.status!=='watching' && (consoleBusy || Boolean(watchPoll) || running);
  }
  function showWatch(session) {
    watchState=session;
    const seconds=Math.floor(session.elapsedMs/1000);
    const elapsed=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    const active=session.status==='watching';
    watch.textContent=active?'Stop watch':'Start 10-minute watch';
    watchStatus.dataset.state=session.status;
    watchStatus.dataset.updates=String(session.updates);
    const parts=[
      active?'Watching':session.status==='complete'?'Watch complete':'Watch stopped',
      elapsed+' / 10:00',session.updates+' verified '+(session.updates===1?'update':'updates')
    ];
    if (session.lastAt) parts.push('Last '+clock(session.lastAt).slice(0,8)+' UTC');
    if (session.error) parts.push(session.error+(active?' Retrying.':''));
    if (!active && session.polling) parts.push('Finishing current scan');
    watchStatus.textContent=parts.join(' · ');
    refreshControls();
  }
  watch.onclick=()=>{
    if (watchState?.status==='watching') return stopWatch();
    if (consoleBusy || running || watchPoll) return;
    stopWatch=startFleetWatch(async()=>{
      watchPoll=runOnce('fleet',()=>{},'Scheduled free fleet scan',true);
      try {
        const result=await watchPoll;
        if (!result.loggedAt) throw Error(result.message);
        return result.loggedAt;
      } finally {watchPoll=undefined;}
    },showWatch);
  };
  async function run(view, emit, command) {
    stopWatch?.();
    if (watchPoll) await watchPoll;
    return runOnce(view,emit,command);
  }
  window.addEventListener('pagehide',()=>stopWatch?.());
  scan.onclick = () => submit('Request fleet readings'); monitor.onclick = () => submit('Open live truck 72 pass');
  refreshLabel();
  fetch('/api/live-fleet',{cache:'no-store',signal:AbortSignal.timeout(10000)}).then(async r=>{if(r.ok) wallets(await r.json());}).catch(()=>{});
  return {run,setBusy(value) { consoleBusy=value; refreshControls(); }};
}
