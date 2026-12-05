import { decodeFleetMemos } from './fleet-memo-codec.mjs';

const base58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const knownAddress = value => typeof value === 'string' && value.length >= 32 && value.length <= 44 && base58.test(value);
const knownSignature = value => typeof value === 'string' && value.length >= 64 && value.length <= 88 && base58.test(value);
const active = exchange => exchange && ['publishing','sending','submitted','queued','pending'].includes(exchange.status);
const utc = value => {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? time.toISOString().slice(11,19)+' UTC' : '';
};
function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}
function explorer(kind, value, text) {
  const link = node('a',text);
  link.href = 'https://explorer.solana.com/'+kind+'/'+value+'?cluster=devnet';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
function mountMemoPanel(root) {
  root.innerHTML = `
    <header class="memo-head"><div><h2>Wallet messages</h2>
      <p>The agent sends a request. The Pi records a fingerprint of its sensor readings on Solana devnet. Open either receipt to inspect its memo.</p></div>
      <button class="btn primary" id="memo-publish" type="button" disabled>Send fleet request on devnet</button></header>
    <div class="memo-wallets">
      <div><span>Agent message wallet <small id="memo-agent-activity" hidden></small></span><div id="memo-agent">Loading address…</div></div>
      <div><span>Carrier message wallet <small id="memo-carrier-activity" hidden></small></span><div id="memo-carrier">Loading address…</div></div>
    </div>
    <div class="memo-summary"><p id="memo-status" role="status">Checking wallet activity…</p>
      <p class="memo-cost"><strong id="memo-transfer">Awaiting transfer receipts</strong><span id="memo-fees">Devnet fees apply on publication</span></p></div>
    <p id="memo-reference" hidden></p>
    <div class="memo-legs">
      <section data-memo-leg="request"><h3>Agent → carrier <span>Request</span></h3><p class="memo-progress">Waiting for a request.</p><div class="memo-parts"></div><div class="memo-decoded"></div></section>
      <section data-memo-leg="reply"><h3>Carrier → agent <span>Reply</span></h3><p class="memo-progress">Waiting for a request.</p><div class="memo-parts"></div><div class="memo-decoded"></div></section>
    </div>`;
  const $ = selector => root.querySelector(selector);
  const button = $('#memo-publish'), status = $('#memo-status');
  const legs = [...root.querySelectorAll('[data-memo-leg]')].map(el => ({
    el,kind:el.dataset.memoLeg,parts:el.querySelector('.memo-parts'),progress:el.querySelector('.memo-progress'),
    preview:el.querySelector('.memo-decoded'),rows:[],decodedMemos:null,
  }));
  let data, requestInFlight = false, timer, previousId, displayedReadingsId;

  function renderLeg(leg, exchange) {
    const parts = exchange?.[leg.kind]?.parts ?? [];
    const confirmed = parts.filter(part=>part.status==='confirmed').length;
    const failed = parts.some(part=>part.status==='failed');
    const pending = parts.length > confirmed && active(exchange);
    leg.el.dataset.status = failed ? 'failed' : pending ? 'pending' : confirmed && confirmed===parts.length ? 'confirmed' : 'idle';
    leg.progress.textContent = parts.length
      ? confirmed+' of '+parts.length+' memo'+(parts.length===1?'':'s')+' confirmed'
      : !exchange ? 'Waiting for a request.' : exchange.status==='failed' ? 'No memo published.' : leg.kind==='request' ? 'Preparing request…' : 'Awaiting the carrier’s reply…';
    for (const [i,part] of parts.entries()) {
      let row = leg.rows[i];
      if (!row) {
        const wrap=node('div');wrap.className='memo-part';
        const details=node('details'), title=node('summary'), contents=node('code');
        details.open=exchange.privacy==='commitment-v2';
        const proof=node('div');proof.className='memo-proof';
        details.append(title,contents);wrap.append(details,proof);leg.parts.append(wrap);
        row={title,contents,proof};leg.rows.push(row);
      }
      const memo = part.memo || '';
      const byteCount = new TextEncoder().encode(memo).length;
      const label = ({queued:'Queued',submitted:'Submitted',sending:'Sending',confirmed:'Confirmed',failed:'Failed'})[part.status] || 'Pending';
      const money=part.status==='confirmed' ? ' · '+(part.transferLamports ?? 0)+' lamports sent · '+part.feeLamports.toLocaleString('en-GB')+' lamports fee' : '';
      row.title.textContent=(parts.length>1?'Part '+(i+1)+' of '+parts.length:'Memo')+' · '+byteCount+' bytes · '+label+money;
      if (row.contents.textContent!==memo) row.contents.textContent=memo;
      if (row.proof.dataset.signature!==(part.signature||'')) {
        row.proof.dataset.signature=part.signature||'';
        row.proof.replaceChildren();
        if (knownSignature(part.signature)) {
          const label='View '+leg.kind+' part '+(i+1)+' in Solana Explorer';
          const link=explorer('tx',part.signature,'Explorer ↗');link.setAttribute('aria-label',label);row.proof.append(link);
        }
      }
    }
    if (!parts.length || confirmed!==parts.length) return;
    if (leg.kind==='request' && exchange.privacy==='commitment-v2') return;
    if (leg.kind==='reply' && ['commitment-v1','commitment-v2'].includes(exchange.privacy)) {
      leg.preview.textContent=exchange.fingerprintVerified===true
        ? 'Fingerprint verified. The Pi’s sensor readings match the receipt.'
        : 'Public fingerprint recorded. Its match with the Pi’s sensor readings is unverified.';
      return;
    }
    const memos=parts.map(part=>part.memo);
    const stamp=memos.join('\n');
    if (leg.decodedMemos===stamp) return;
    leg.decodedMemos=stamp;
    decodeFleetMemos(memos).then(({kind,payload})=>{
      if (leg.decodedMemos!==stamp || kind!==leg.kind) return;
      if (kind==='request') {
        leg.preview.textContent=payload.message;
      } else {
        const readings=payload.readings;
        const sample=readings.find(r=>r.tripId==='TRK-072') || readings[0];
        if (sample) leg.preview.textContent='Historical public virtual fleet data · '+readings.length+' truck readings · '+sample.tripId+' reported '+sample.temp.toFixed(1)+'°C, door '+sample.door+'.';
      }
    }).catch(()=>{if(leg.decodedMemos===stamp)leg.preview.textContent='The browser could not reassemble these memo parts.';});
  }

  function render(state) {
    if (state?.network!=='devnet' || !knownAddress(state.wallets?.agent) || !knownAddress(state.wallets?.carrier) || state.wallets.agent===state.wallets.carrier) {
      throw Error('The devnet message wallets are unavailable.');
    }
    const exchange=state.exchange;
    if (exchange && (!exchange.id || !Array.isArray(exchange.request?.parts) || !Array.isArray(exchange.reply?.parts))) {
      throw Error('Wallet activity could not be read.');
    }
    data=state;
    for (const role of ['agent','carrier']) {
      const account=$('#memo-'+role);
      const address=state.wallets[role];
      if (account.textContent!==address) account.replaceChildren(explorer('address',address,address));
      const kind = role==='agent' ? 'request' : 'reply';
      const parts = exchange?.[kind]?.parts ?? [];
      const indicator = $('#memo-'+role+'-activity');
      const unfinished = parts.filter(part=>part.status!=='confirmed');
      indicator.hidden = !active(exchange) || !unfinished.length;
      if (!indicator.hidden) {
        const sent = unfinished.some(part=>part.status==='submitted');
        indicator.textContent = sent ? 'Awaiting confirmation' : kind==='request' ? 'Request queued' : 'Reply queued';
        indicator.dataset.submitted = String(sent);
      }
    }
    if (previousId!==exchange?.id) {
      previousId=exchange?.id;
      for (const leg of legs) {
        leg.parts.replaceChildren();leg.preview.textContent='';leg.rows=[];leg.decodedMemos=null;
      }
    }
    for (const leg of legs) renderLeg(leg,exchange);
    const parts=legs.flatMap(leg=>exchange?.[leg.kind]?.parts||[]);
    const fees=parts.filter(p=>Number.isSafeInteger(p.feeLamports) && p.feeLamports>=0);
    const amount = kind => exchange?.[kind]?.parts.reduce((n,p)=>n+(p.status==='confirmed' ? p.transferLamports ?? 0 : 0),0) ?? 0;
    $('#memo-transfer').textContent=amount('request')+' sent / '+amount('reply')+' returned (lamports)';
    $('#memo-fees').textContent=fees.length ? 'Recorded fees · '+fees.reduce((n,p)=>n+p.feeLamports,0).toLocaleString('en-GB')+' lamports'
      : exchange ? 'Awaiting recorded fees' : 'Devnet fees apply on publication';
    const reference=$('#memo-reference'); reference.hidden=!exchange;
    if(exchange) reference.textContent='Exchange '+exchange.id+' · Started '+utc(exchange.createdAt)+' · Updated '+utc(exchange.updatedAt);
    const next=Date.parse(state.nextAllowedAt);
    const message=!exchange ? 'Ready for a fleet request.' : exchange.status==='confirmed' ? 'Request and reply confirmed on devnet.' :
      exchange.status==='failed' ? 'Exchange stopped. '+(exchange.error||'Review the transaction details below.') :
      active(exchange) ? 'Exchange in progress. Checking Solana confirmations…' : 'Last known exchange state · '+exchange.status;
    status.textContent=message+(next>Date.now()&&!active(exchange)?' Next request available at '+utc(state.nextAllowedAt)+'.':'');
    if (exchange?.status==='confirmed' && (!exchange.privacy || exchange.fingerprintVerified===true) && Array.isArray(exchange.readings) && exchange.readings.length && exchange.id!==displayedReadingsId) {
      displayedReadingsId=exchange.id;
      const cutoff=Date.now()-600000;
      const fresh=exchange.readings.filter(r=>Number.isFinite(r.temp) && ['open','closed'].includes(r.door) && Date.parse(r.at)>=cutoff && Date.parse(r.at)<=Date.now()+30000);
      if(fresh.length) window.dispatchEvent(new CustomEvent('fleet-readings',{detail:fresh}));
    }
  }

  function refreshButton() {
    const cooldown=Date.parse(data?.nextAllowedAt)>Date.now();
    button.disabled=requestInFlight || !data || Boolean(active(data.exchange)) || cooldown;
    button.textContent=active(data?.exchange) ? 'Publishing on devnet…' : 'Send fleet request on devnet';
  }
  async function update(publish=false) {
    if (requestInFlight || (publish && button.disabled)) return;
    clearTimeout(timer);requestInFlight=true;refreshButton();
    if(publish) status.textContent='Sending the fleet request to the agent wallet…';
    let delay=15000;
    try {
      const res=await fetch('/api/fleet-memos',publish ? {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'publish'}),signal:AbortSignal.timeout(30000),
      } : {cache:'no-store',signal:AbortSignal.timeout(12000)});
      const body=await res.json();
      if(!res.ok) throw Error(body.message||'Wallet activity is temporarily unavailable.');
      render(body);
      if (active(body.exchange)) delay=1800;
      else if (Date.parse(body.nextAllowedAt)>Date.now()) delay=Math.min(delay,Date.parse(body.nextAllowedAt)-Date.now()+100);
    } catch (err) {
      status.textContent=publish ? 'Checking wallet activity before another request. '+err.message : 'Could not refresh wallet activity. Retrying. '+err.message;
      // Refresh shared state after an ambiguous POST; never repeat a publish automatically.
      data=undefined;delay=3500;
    } finally {
      requestInFlight=false;refreshButton();
      if(!document.hidden)timer=setTimeout(()=>update(),delay);
    }
  }
  button.addEventListener('click',()=>update(true));
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)update();});
  update();
}

const root = document.getElementById('fleet-memos');
if (root) mountMemoPanel(root);
