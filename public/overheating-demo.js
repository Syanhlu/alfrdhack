import { escrowContractLinks } from './escrow-contract.js';

const root = document.querySelector('#overheating-demo');
const seller = root?.dataset.role==='seller';
const params = new URLSearchParams(location.search);
const requested = params.get('run') ?? params.get('demo');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const savedKey = 'cold-relay-overheat-v1';

function openSharedAgreement() {
  if(seller)return;
  if(location.hash==='#freight-agreement'){
    const url=new URL(location.href);url.hash='overheating-demo';
    history.replaceState(null,'',url);
    requestAnimationFrame(()=>root.scrollIntoView({block:'start'}));
  } else if(location.hash==='#shared-freight'){
    document.querySelector('#shared-freight').open=true;
  }
}
openSharedAgreement();
window.addEventListener('hashchange',openSharedAgreement);
if(root && (!seller || uuid.test(requested))) mount();

function mount(){
  root.hidden=false;
  root.innerHTML=`
    <header class="heat-head" id="overheating"><div><span class="heat-truck">TRK-072 · STRAWBERRY SHIPMENT</span>
      <h2>Overheating truck</h2><p>When the trailer warms past 6°C, the freight payment stays in escrow for review.</p></div>
      <button id="heat-start" class="btn primary" type="button">Start truck 72</button></header>
    <div class="heat-body"><div class="heat-sensor">
      <div class="heat-sensor-head"><span>Scripted trailer temperature</span><strong id="heat-temp">— °C</strong></div>
      <div class="heat-plot"><svg id="heat-chart" viewBox="0 0 560 120" preserveAspectRatio="none" role="img" aria-label="Recorded trailer temperature over the seven-minute journey">
        <path class="heat-grid" d="M0 24H560 M0 60H560 M0 114H560"/>
        <line id="heat-limit" x1="0" x2="560" y1="78" y2="78"/>
        <polyline id="heat-line" points=""/><polyline id="heat-hot-line" points=""/>
        <line id="heat-cross" x1="0" x2="0" y1="0" y2="120" hidden/>
      </svg><span class="heat-limit-label">6°C limit</span><span id="heat-empty">Waiting for the truck</span></div>
      <div class="heat-axis"><span>Journey start</span><span id="heat-position">7-minute journey</span></div>
    </div><div class="heat-payment">
      <p id="heat-status" role="status">Ready to run</p><h3 id="heat-outcome">Freight payment</h3>
      <strong id="heat-amount">1.00 <small>USDC</small></strong>
      ${escrowContractLinks}
      <dl><div><dt>Withheld for dispute</dt><dd id="heat-withheld">0.00</dd></div><div><dt>Paid to seller</dt><dd id="heat-paid">0.00</dd></div></dl>
      <p id="heat-decision">Starting the truck reserves the buyer’s deposit.</p>
      <aside class="heat-receipt"><span>Earlier settlement on public Solana devnet</span>
        <a href="https://explorer.solana.com/tx/3MBZHcWtZsB39zryGtNw5JE5X7cMxrJ4Lbg6Qwwh5k8SksC6an2yx6jkf8Qfo9mPKTPksfmt7Bz77xMTFCwCS8zE?cluster=devnet" target="_blank" rel="noopener noreferrer">Truck 72 receipt · 1.00 USDC held</a></aside>
    </div></div><div class="heat-foot"><span id="heat-source">Raspberry Pi · local Solana ledger · virtual funds</span><a id="heat-share" hidden></a></div>
    <p id="heat-notice" role="status" hidden></p>
    <details id="heat-proof" hidden><summary>Verified settlement fingerprint</summary><code></code></details>`;
  const el=id=>document.getElementById(id);
  const button=el('heat-start'),notice=el('heat-notice'),share=el('heat-share');
  const money=value=>(value/1e6).toFixed(2);
  let saved;
  try{saved=JSON.parse(sessionStorage.getItem(savedKey));}catch{}
  let id=uuid.test(requested)?requested:(!seller && uuid.test(saved?.id)?saved.id:null);
  let pending=!!id && saved?.id===id && saved?.pending===true && !seller;
  let state=null,timer,inFlight=false,revision=0,failures=0;

  function remember(){
    if(seller)return;
    try{if(id)sessionStorage.setItem(savedKey,JSON.stringify({id,pending}));else sessionStorage.removeItem(savedKey);}catch{}
  }
  function link(){
    share.hidden=!id;
    if(id){share.href=(seller?'/':'/seller')+'?run='+encodeURIComponent(id)+'#overheating';
      share.textContent=seller?'View this run as buyer ↗':'View this run as seller ↗';}
  }
  function showNote(text=''){notice.hidden=!text;notice.textContent=text;}
  function draw(d){
    const temps=d?.temperatures||[], last=temps.at(-1);
    const point=(t,i)=>(i*560/(d.totalChecks-1)).toFixed(1)+','+(114-(t-4)*18).toFixed(1);
    const first=d?.firstBreachIndex;
    const all=temps.map(point);
    el('heat-line').setAttribute('points',(first==null?all:all.slice(0,first+1)).join(' '));
    el('heat-hot-line').setAttribute('points',first==null?'':all.slice(Math.max(first-1,0)).join(' '));
    const cross=el('heat-cross');cross.toggleAttribute('hidden',first==null);
    if(first!=null){const x=first*560/(d.totalChecks-1);cross.setAttribute('x1',x);cross.setAttribute('x2',x);}
    el('heat-temp').textContent=last==null?'— °C':last.toFixed(1)+'°C';
    const elapsed=Math.max(0,(temps.length-1)*6);
    el('heat-position').textContent=temps.length?Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0')+' / 7:00':'7-minute journey';
    el('heat-empty').hidden=!!temps.length;
  }
  function paint(d){
    const held=d?.status==='held', confirmed=d?.vmStatus==='review', checked=d?.checked||0;
    root.dataset.state=d?.status || (id?'starting':'ready');
    root.dataset.confirmed=String(confirmed===true);
    el('heat-status').textContent=held?(confirmed?'Dispute hold confirmed':'Limit exceeded'):d?'Monitoring truck':id?'Connecting to the Pi…':'Ready to run';
    el('heat-outcome').textContent=held?'Payment withheld':d?'Reserved in escrow':'Freight payment';
    el('heat-decision').textContent=held
      ? 'At '+d.temperatures[d.firstBreachIndex].toFixed(1)+'°C the truck crossed the 6°C limit. The full deposit stays in escrow for review.'
      : d?'The contract is watching for a reading above 6°C.':'Starting the truck reserves the buyer’s deposit.';
    el('heat-withheld').textContent=money(d?.withheldMicros||0);
    el('heat-paid').textContent=money(d?.payoutMicros||0);
    el('heat-source').textContent=(d?checked+' / '+d.totalChecks+' checks · ':'')+'Raspberry Pi · local Solana ledger · virtual funds';
    el('heat-proof').hidden=!confirmed;
    el('heat-proof').querySelector('code').textContent=confirmed?d.fingerprint:'';
    button.hidden=seller;
    button.disabled=!seller && !!id && !held;
    button.textContent=held?'Replay shipment':d?'Truck en route…':id?'Starting truck…':'Start truck 72';
    draw(d);link();
  }
  function valid(data){
    const d=data?.demo;
    return data?.verified===true && data.source==='strawberry-pi' && data.mode==='demo' && data.ledger==='local-solana-vm' &&
      d?.id===id && d.truckId==='TRK-072' && d.amountMicros===1000000 && d.limitC===6 && d.totalChecks===71 &&
      ['monitoring','held'].includes(d.status) && Array.isArray(d.temperatures) &&
      d.temperatures.length===d.checked && d.checked<=d.totalChecks && d.temperatures.every(Number.isFinite) &&
      d.payoutMicros===0 && d.heldMicros===1000000 &&
      (d.status==='held'
        ? Number.isInteger(d.firstBreachIndex) && d.temperatures[d.firstBreachIndex]>6 && d.withheldMicros===1000000
        : d.firstBreachIndex==null && d.withheldMicros===0) &&
      (d.vmStatus==='funded' || (d.vmStatus==='review' && d.status==='held' && /^[a-f0-9]{64}$/.test(d.fingerprint)));
  }
  async function sync(starting=false){
    if(!id || inFlight || (!starting && document.hidden))return;
    clearTimeout(timer);inFlight=true;const version=revision;
    let retryStart=false,again=true;
    try{
      const res=await fetch('/api/agreement?demo='+encodeURIComponent(id),{
        method:starting?'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(9000),
        ...(starting?{headers:{'Content-Type':'application/json'},body:'{"action":"start"}'}:{})});
      if(version!==revision)return;
      if(!res.ok){
        if(!starting && res.status===404 && pending){retryStart=true;return;}
        if(res.status===404 || res.status===429){
          again=false;id=null;pending=false;state=null;remember();paint(null);
          showNote(res.status===429?'The Pi is handling other shipments. Try again in a moment.':'This run has expired.'+(seller?'':' Start the truck again.'));
          return;
        }
        throw Error();
      }
      const data=await res.json();
      if(version!==revision)return;
      if(!valid(data))throw Error();
      pending=false;failures=0;remember();showNote();
      const next=data.demo;
      if(!state || next.checked>state.checked || (next.checked===state.checked && next.vmStatus==='review' && state.vmStatus!=='review')){
        state=next;paint(state);
      }
      again=state.vmStatus!=='review';
    }catch{
      if(version!==revision)return;
      failures++;showNote('Reconnecting to the same run…');
    }finally{
      if(version===revision){
        inFlight=false;
        if(again && !document.hidden)timer=setTimeout(()=>sync(retryStart),failures?Math.min(5000,1000*failures):550);
      }
    }
  }
  button.onclick=()=>{
    if(button.disabled || seller)return;
    revision++;clearTimeout(timer);inFlight=false;state=null;failures=0;
    id=crypto.randomUUID();pending=true;remember();showNote();paint(null);
    if(requested!==null){const url=new URL(location.href);url.searchParams.delete('demo');url.searchParams.set('run',id);history.replaceState(null,'',url);}
    void sync(true);
  };
  document.addEventListener('visibilitychange',()=>{
    clearTimeout(timer);if(!document.hidden && id && state?.vmStatus!=='review')void sync();
  });
  paint(null);if(id)void sync();
}
