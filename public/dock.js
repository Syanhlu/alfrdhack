const root = document.querySelector('#dock');
const select = root.querySelector('select');
const run = root.querySelector('button');
const result = root.querySelector('[role=status]');
const evidence = root.querySelector('details');
const fingerprint = evidence.querySelector('code');
const address = root.querySelector('.dock-account');
const reportAddress = root.querySelector('.dock-report');
const reportStatus = root.querySelector('.dock-report-status');
const labels = {
  unfunded:'Awaiting the 1.00 devnet USDC deposit.',
  funded:'1.00 devnet USDC in escrow. Waiting for verified arrival.',
  paid:'All readings stayed within 0–6°C. The carrier received the full holdback.',
  claim:'Closed-door warming triggered a claim. Both parties must agree to release the disputed amount.',
  review:'The signed readings need manual review. The full holdback stays in escrow.',
  resolved:'The buyer and carrier signed a resolution.'
};
async function refresh(submit) {
  const tripId=select.value;
  select.disabled=run.disabled=true;
  address.hidden=evidence.hidden=reportAddress.hidden=true;
  reportStatus.textContent='';
  result.textContent=submit?'Funding the booking, publishing its report and settling from Solana…':'Checking devnet…';
  let allowed=false;
  try {
    const r=await fetch('/api/dock'+(submit?'':'?tripId='+tripId),submit?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tripId})}:{cache:'no-store'});
    const data=await r.json();
    result.textContent=data.message || labels[data.status] || 'Escrow status unavailable.';
    if (data.escrow && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(data.escrow)) {
      address.href='https://explorer.solana.com/address/'+data.escrow+'?cluster=devnet';address.hidden=false;
    }
    if (data.reportPublished && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(data.report)) {
      reportAddress.href='https://explorer.solana.com/address/'+data.report+'?cluster=devnet';reportAddress.hidden=false;
      reportStatus.textContent='Signed arrival report stored on Solana. Settlement reads this account.';
    }
    if (['paid','claim','review','resolved'].includes(data.status)) {
      result.textContent+=' Carrier paid '+(data.paidMicros/1e6).toFixed(2)+' · Still in escrow '+(data.heldMicros/1e6).toFixed(2)+' devnet USDC.';
      if (data.reportPublished && /^[a-f0-9]{64}$/.test(data.fingerprint)) {
        fingerprint.textContent=data.fingerprint;
        evidence.querySelector('a').href='/api/dock?tripId='+tripId+'&evidence=signed';
        evidence.hidden=false;
      }
    }
    allowed=['funded','unfunded'].includes(data.status);
    run.textContent=data.status==='funded'?'Resume dock settlement':'Fund 1.00 devnet USDC and replay arrival';
  } catch {result.textContent='The dock service could not be reached.';}
  finally {select.disabled=false;run.disabled=!allowed;}
}
select.onchange=()=>refresh(false);
run.onclick=()=>refresh(true);
root.querySelector('.dock-recheck').onclick=()=>{if (!select.disabled) refresh(false);};
refresh(false);
