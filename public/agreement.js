import {mountDockSettlement} from './dock.js';
import {escrowContractLinks} from './escrow-contract.js';

const root = document.getElementById('freight-agreement');
const seller = root.dataset.role === 'seller';
const roleUrl = seller ? '/#shared-freight' : '/seller#freight-agreement';
const states = {
  proposed:'Awaiting buyer approval', monitoring:'Checking the shipment', held:'Held for dispute', released:'Released to seller',
};
const amount = n => (n/1000000).toFixed(2);
const utc = date => new Date(date).toLocaleTimeString('en-GB',{timeZone:'UTC',hour12:false})+' UTC';

root.innerHTML = `
  <header class="agreement-heading">
    <div><h2>Freight escrow</h2><p>Virtual funds · Local Solana ledger on the Pi</p></div>
    <span id="agreement-status" role="status">Connecting to the Pi…</span>
  </header>
  <div class="agreement-body">
    <div class="agreement-main">
      <h3 id="agreement-headline">Set a temperature rule for the freight payment</h3>
      <p id="agreement-description">The buyer reserves 1.00 USDC. A reading outside 0–6°C holds the payment for dispute. An in-range delivery pays the seller.</p>
      <div id="agreement-controls">
        ${seller ? '<label id="scenario-choice">Shipment scenario<select id="agreement-trip"><option value="TRK-072">TRK-072 · Trailer warms up</option><option value="TRK-081">TRK-081 · Stays within range</option></select></label>' : ''}
        <button type="button" class="btn primary" id="agreement-action" disabled hidden></button>
        <a id="agreement-switch" href="${roleUrl}">${seller?'Open buyer desk':'Set terms on the seller console'} ↗</a>
      </div>
      <p id="agreement-notice" role="status" hidden></p>
    </div>
    <div class="agreement-balances">
      <span>Freight payment</span><strong>1.00 <small>USDC</small></strong>
      ${escrowContractLinks}
      <dl><div><dt>In escrow</dt><dd id="agreement-held">—</dd></div><div><dt>Paid to seller</dt><dd id="agreement-paid">—</dd></div></dl>
    </div>
  </div>
  <div id="agreement-trace" hidden>
    <ol aria-label="Agreement progress"><li>Seller terms</li><li>Buyer deposit</li><li>Pi checks</li><li>Settlement</li></ol>
    <progress aria-label="Contract checks completed" max="71" value="0"></progress>
    <div class="agreement-meta"><span id="agreement-checks"></span><span id="agreement-stamp"></span></div>
    <details id="agreement-proof" hidden><summary>Signed settlement evidence</summary><p>The Pi verified the arrival in its local Solana runtime. The fingerprint identifies the signed settlement summary.</p><code></code></details>
  </div>
  ${seller ? '' : '<details id="agreement-devnet"><summary>Solana devnet settlement</summary><div class="agreement-chain"></div></details>'}`;

const byId = id => document.getElementById(id);
const action = byId('agreement-action'), jump = byId('agreement-switch');
const notice = byId('agreement-notice'), select = byId('agreement-trip'), details = byId('agreement-devnet');
let current, busy=false, version=0, timer, online=false, since, actionId;
const liveSettlement = details && mountDockSettlement(details, ()=>current?.tripId);

function showNotice(text) {
  notice.textContent=text; notice.hidden=!text;
}
function render() {
  const a=current, state=a?.status ?? 'empty', terminal=state==='held' || state==='released';
  root.dataset.status=state;
  byId('agreement-status').textContent=states[state] || 'Awaiting seller terms';
  const titles={
    empty:seller?'Create a freight agreement':'Try a temperature-triggered payment',
    proposed:(seller?'Seller offer for ':'Review the terms for ')+a?.tripId,
    monitoring:'The buyer’s deposit is in escrow',
    held:'A temperature breach put the payment on hold',
    released:'The shipment arrived within range',
  };
  const messages={
    empty:seller?'Choose a shipment. The agreement reserves 1.00 USDC until delivery and holds the full amount if the temperature leaves 0–6°C.':'Start on the seller console and set a rule for a strawberry truck. Then return here to approve the deposit and watch the Pi enforce the rule.',
    proposed:'The buyer reserves 1.00 USDC. If the shipment leaves 0–6°C, the full payment stays in escrow for dispute. An in-range arrival pays the seller.',
    monitoring:(a?.tripId ?? '')+' is en route. The Pi checks the agreed 0–6°C range and applies the rule automatically.',
    held:(a?.tripId ?? '')+(a?.reason==='below'?' fell below 0°C.':' exceeded 6°C.')+' The full 1.00 USDC stays in escrow for buyer and seller review.',
    released:(a?.tripId ?? '')+' completed all 71 checks within 0–6°C. The agreement automatically released 1.00 USDC to the seller.',
  };
  byId('agreement-headline').textContent=titles[state];byId('agreement-description').textContent=messages[state];
  byId('agreement-held').textContent=amount(a?.inEscrowMicros || 0);byId('agreement-paid').textContent=amount(a?.paidMicros || 0);
  const final=terminal && (a.vmStatus==='review' || a.vmStatus==='paid');
  const create=seller && (state==='empty' || state==='proposed' || final);
  if(seller && state==='proposed' && select.dataset.offer!==a.id) {
    select.dataset.offer=a.id;select.value=a.tripId;actionId=null;
  }
  action.hidden=!(create || (!seller && state==='proposed'));
  action.textContent=create ? (terminal?'Create next agreement':state==='proposed'?'Update unfunded offer':'Create agreement') : 'Approve & reserve 1.00 USDC';
  action.disabled=busy || !online || (seller && state==='proposed' && select.value===a.tripId);
  if (seller) {byId('scenario-choice').hidden=!create;select.disabled=busy || !online;}
  jump.textContent=seller ? (state==='proposed'?'Continue as buyer ↗':'Open buyer desk ↗') :
    state==='empty'?'Set terms on the seller console ↗':final?'Run another scenario as seller ↗':'View seller console ↗';
  jump.className=(seller?state==='proposed':state==='empty' || final)?'btn primary':'';
  const trace=byId('agreement-trace');trace.hidden=!a;
  if(a){
    const steps=[true,Boolean(a.fundedAt),a.checked>0,terminal];
    const labels=['Seller terms','Buyer deposit','Pi checks',state==='held'?'Dispute hold':state==='released'?'Seller paid':'Settlement'];
    trace.querySelectorAll('li').forEach((li,i)=>{li.dataset.done=String(steps[i]);li.textContent=labels[i];});
    const progress=trace.querySelector('progress');progress.max=a.totalChecks;progress.value=a.checked;
    byId('agreement-checks').textContent=a.checked+' / '+a.totalChecks+' checks'+(state==='held'?(final?' · Arrival verified, dispute open':' · Breach detected, funds held'):'');
    const proof=byId('agreement-proof');
    proof.hidden=!(final && typeof a.fingerprint==='string' && /^[a-f0-9]{64}$/.test(a.fingerprint));
    if(!proof.hidden) proof.querySelector('code').textContent=a.fingerprint;
    byId('agreement-stamp').textContent='Pi verified · '+utc(a.decidedAt || since);
  }
  if(details) {details.hidden=!a;liveSettlement.sync(a?.tripId);}
}

function useSnapshot(data){
  if(data?.mode!=='demo' || data.source!=='strawberry-pi' || data.verified!==true || !Number.isFinite(Date.parse(data.asOf))) throw Error('Unable to verify the agreement.');
  const a=data.agreement;
  if(a!==null && (!a || !Object.hasOwn(states,a.status) || !['TRK-072','TRK-081'].includes(a.tripId) || !a.id ||
    a.amountMicros!==1000000 || a.minC!==0 || a.maxC!==6 || a.totalChecks!==71 || !Number.isInteger(a.checked) || a.checked<0 || a.checked>a.totalChecks ||
    ![a.inEscrowMicros,a.paidMicros].every(n=>Number.isSafeInteger(n) && n>=0 && n<=1000000))) throw Error('Unexpected agreement terms.');
  current=a;since=data.asOf;online=true;
}

function schedule(){
  clearTimeout(timer);
  if(!document.hidden) timer=setTimeout(read,current?.vmStatus==='funded'?850:2400);
}
async function read(){
  if(busy || document.hidden) return;
  clearTimeout(timer);
  const seq=++version;
  try {
    const res=await fetch('/api/agreement',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if (!res.ok) throw Error();
    const data=await res.json();
    if(seq!==version) return;
    useSnapshot(data);render();
    if(notice.dataset.retry==='1') {showNotice('');delete notice.dataset.retry;}
  } catch {
    if(seq!==version) return;
    online=false;action.disabled=true;
    byId('agreement-status').textContent='Connection interrupted';
    showNotice('Waiting for a verified update from the Pi…');notice.dataset.retry='1';
  } finally {if(seq===version) schedule();}
}
action.onclick=async()=>{
  if(busy || !online || action.hidden || action.disabled) return;
  busy=true;clearTimeout(timer);++version;action.disabled=true;if(select)select.disabled=true;
  showNotice(seller?'Sending seller terms to the Pi…':'Reserving the deposit…');
  try{
    const input=seller?{action:'create',id:actionId??=crypto.randomUUID(),tripId:select.value,previousId:current?.id ?? null}:
      {action:'fund',id:current.id};
    const res=await fetch('/api/agreement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(12000)});
    if (res.status===409) {actionId=null;throw Error('The agreement changed. Checking the latest terms…');}
    if (!res.ok) throw Error('The Pi could not confirm this action. Checking the agreement…');
    useSnapshot(await res.json());actionId=null;showNotice('');
  } catch(error){showNotice(error.message || 'Checking the latest terms…');}
  finally {busy=false;if(online)render();void read();}
};
select?.addEventListener('change',()=>{actionId=null;if(online)render();});
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)void read();});
void read();
