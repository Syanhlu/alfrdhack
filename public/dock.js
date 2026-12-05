const statuses={
  unfunded:'Ready to fund. This separate contract uses devnet USDC.',
  funded:'The deposit is in escrow. Resume the signed arrival check.',
  paid:'The signed arrival was in range. The carrier received its payment.',
  review:'The Pi reported a temperature breach. The deposit stays in escrow for dispute.',
  claim:'The deposit stays in escrow for dispute.',
  resolved:'Buyer and carrier jointly resolved the dispute.',
};

export function mountDockSettlement(details, selectedTrip) {
  const body=details.querySelector('.agreement-chain');
  body.innerHTML=`<p>The Solana program settles a separate 1.00 devnet USDC deposit against the Pi’s signed final seven minutes at arrival.</p>
    <p class="dock-status" role="status"></p><div class="dock-actions">
    <button type="button" class="btn primary dock-fund" hidden></button><button type="button" class="btn dock-recheck">Check devnet status</button>
    <a class="dock-address" target="_blank" rel="noopener noreferrer" hidden>View escrow on Solana Explorer ↗</a></div>
    <details class="dock-proof" hidden><summary>Signed arrival evidence</summary><code></code><a>Download signed summary</a></details>`;
  const status=body.querySelector('.dock-status'),fund=body.querySelector('.dock-fund'),check=body.querySelector('.dock-recheck');
  const address=body.querySelector('.dock-address'),proof=body.querySelector('.dock-proof');
  let trip,seq=0,offer=null,submitting=false;
  async function refresh(submit=false){
    const requestTrip=selectedTrip();
    if(!requestTrip || submitting || (submit && (!offer || offer.trip!==requestTrip || fund.hidden)))return;
    if(submit)submitting=true;
    const version=++seq;
    check.disabled=fund.disabled=true;offer=null;fund.hidden=address.hidden=proof.hidden=true;
    status.textContent=submit?'Submitting the approved devnet booking…':'Checking the escrow on Solana devnet…';
    try {
      const res=await fetch('/api/dock'+(submit?'':'?tripId='+requestTrip),{
        cache:'no-store',signal:AbortSignal.timeout(submit?60000:14000),
        ...(submit?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tripId:requestTrip})}:{})
      });
      if(!res.headers.get('content-type')?.includes('application/json')) throw Error();
      const data=await res.json();
      if(version!==seq || selectedTrip()!==requestTrip)return;
      if(data.trip && data.trip!==requestTrip)throw Error();
      if(!res.ok){
        status.textContent=(data.status==='funded'?'The deposit is in escrow. Check its status before resuming.':data.message) || 'The devnet contract is unavailable.';
        return;
      }
      if(data.trip!==requestTrip || !Object.hasOwn(statuses,data.status) || typeof data.escrow!=='string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(data.escrow))throw Error();
      status.textContent=requestTrip+' · '+statuses[data.status];
      address.href='https://explorer.solana.com/address/'+data.escrow+'?cluster=devnet';address.hidden=false;
      if(['paid','review','claim','resolved'].includes(data.status) && /^[a-f0-9]{64}$/.test(data.fingerprint)) {
        proof.querySelector('code').textContent=data.fingerprint;proof.querySelector('a').href='/api/dock?tripId='+requestTrip+'&evidence=signed';proof.hidden=false;
      }
      if(data.status==='unfunded' || data.status==='funded'){
        offer={trip:requestTrip};
        fund.textContent=data.status==='funded'?'Resume devnet settlement':'Approve 1.00 devnet USDC & settle arrival';
        fund.hidden=false;
      }
    } catch{
      if(version===seq)status.textContent=submit?'Devnet confirmation is unavailable. Check the existing escrow before retrying.':'Devnet settlement is unavailable. The Pi holds virtual funds on its local ledger.';
    } finally{
      if(submit)submitting=false;
      if(version===seq){check.disabled=false;fund.disabled=false;}
      else if(submit && details.open)void refresh();
    }
  }
  fund.onclick=()=>refresh(true);check.onclick=()=>refresh();
  details.addEventListener('toggle',()=>{if(details.open)void refresh();});
  return {sync(next){
    if(next===trip)return;
    trip=next;seq++;offer=null;fund.hidden=address.hidden=proof.hidden=true;
    if(details.open && next)void refresh();
  }};
}
