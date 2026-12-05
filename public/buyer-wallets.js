const panel = document.getElementById('buyer-wallet-activity');
const captions = {waiting:'Waiting',queued:'Queued',submitted:'Sent',confirmed:'Confirmed',failed:'Failed',publishing:'In progress'};
const formatTime = value => new Date(value).toLocaleString('en-GB',{timeZone:'UTC',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})+' UTC';
const short = s=>s.slice(0,5)+'…'+s.slice(-5);
function explorer(kind,value,title) {
  const link=document.createElement('a');
  link.href='https://explorer.solana.com/'+kind+'/'+encodeURIComponent(value)+'?cluster=devnet';
  link.rel='noopener noreferrer';link.target='_blank';link.textContent=title+' ↗';
  return link;
}
if (panel) {
  panel.innerHTML=`<header><div><h2>Wallet messages</h2><p>Latest fleet request and carrier reply on Solana devnet.</p></div><span class="bw-state" role="status">Checking receipts…</span></header>
    <div class="bw-legs"></div><p class="bw-totals" hidden></p>
    <details class="bw-details" hidden><summary>Wallet addresses and fingerprint</summary><dl></dl></details>`;
  const status=panel.querySelector('.bw-state'),legs=panel.querySelector('.bw-legs'),details=panel.querySelector('details'),totals=panel.querySelector('.bw-totals');
  let busy=false,timer,previous,active=false;
  function render(data) {
    const {exchange, wallets}=data;
    const state=exchange?.status||'empty';
    active=state==='publishing';
    status.dataset.state=state;status.textContent=exchange ? captions[state] : 'Awaiting exchange';
    legs.replaceChildren();
    for(const leg of exchange?.legs || []) {
      const card=document.createElement('section'),title=document.createElement('h3'),line=document.createElement('p');
      card.dataset.state=leg.status;
      title.textContent=leg.kind==='request' ? 'Agent → carrier' : 'Carrier → agent';
      line.textContent=(leg.kind==='request' ? 'Request' : 'Fingerprint reply')+' · '+captions[leg.status]+(leg.at?' · '+formatTime(leg.at):'');
      card.append(title,line);
      if (leg.memo) {
        const memo=document.createElement('code');
        memo.className='bw-memo';memo.textContent=leg.memo;card.append(memo);
      }
      if (leg.status==='confirmed') {
        const amount=document.createElement('p');
        amount.textContent='Transferred '+leg.transferLamports+' '+(leg.transferLamports===1?'lamport':'lamports')+' · Fee '+leg.feeLamports.toLocaleString('en-GB')+' lamports';
        card.append(amount);
      }
      if(leg.signature) card.append(explorer('tx',leg.signature,'Transaction receipt'));
      legs.append(card);
    }
    totals.hidden=!exchange;
    if(exchange) {
      const confirmed=exchange.legs.filter(leg=>leg.status==='confirmed');
      const fee=confirmed.reduce((n,leg)=>n+leg.feeLamports,0);
      const sent=confirmed.find(leg=>leg.kind==='request')?.transferLamports ?? 0;
      const returned=confirmed.find(leg=>leg.kind==='reply')?.transferLamports ?? 0;
      totals.textContent=confirmed.length+' of 2 confirmed · '+sent+' sent / '+returned+' returned (lamports) · Network fees '+fee.toLocaleString('en-GB')+' lamports';
    }
    const dl=details.querySelector('dl');dl.replaceChildren();
    for(const [role,address] of [['Agent',wallets.agent],['Carrier',wallets.carrier]]) {
      const term=document.createElement('dt'),value=document.createElement('dd');term.textContent=role;
      const link=explorer('address',address,short(address));link.title=address;value.append(link);dl.append(term,value);
    }
    const digest=exchange?.legs.find(leg=>leg.kind==='reply')?.fingerprint;
    if(digest) {
      const term=document.createElement('dt'),value=document.createElement('dd');
      term.textContent='SHA-256';value.textContent=digest;dl.append(term,value);
    }
    details.hidden=false;
  }
  async function refresh() {
    if (busy || document.hidden) return;
    clearTimeout(timer);busy=true;
    try {
      const response=await fetch('/api/buyer?activity=wallets',{cache:'no-store',signal:AbortSignal.timeout(12000)});
      if(!response.ok) throw Error();
      const data=await response.json(),stamp=JSON.stringify(data);
      if (stamp!==previous) {render(data);previous=stamp;}
    } catch {
      previous=null;active=false;status.dataset.state='failed';status.textContent='Receipt check unavailable';
    } finally {
      busy=false;if(!document.hidden)timer=setTimeout(refresh,active?1800:12000);
    }
  }
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)void refresh();});
  void refresh();
}
