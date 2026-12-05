import { liveCommand, mountLiveFleet } from './live-fleet.js';

async function request(path, options = {}) {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(35000), ...options });
  const data = await response.json();
  return { data, ok: response.ok };
}
function receiptUrl(a) {
  try {
    const u = new URL(a.explorerUrl || ('https://explorer.solana.com/tx/' + a.signature + '?cluster=devnet'));
    return u.origin === 'https://explorer.solana.com' && /^\/tx\/[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(u.pathname) && u.searchParams.get('cluster') === 'devnet' ? u.href : null;
  } catch { return null; }
}
async function readReceipt(id) {
  const { data } = await request('/api/access?tripId=' + encodeURIComponent(id));
  if (!data.status || data.status === 'unavailable') throw Error(data.message || 'The payment service returned an unreadable receipt.');
  return data;
}
async function buyTrip(id) {
  const { data } = await request('/api/access', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tripId: id }),
  });
  if (!data.status || data.status === 'unavailable') throw Error(data.message || 'The payment outcome is unknown. Check this same receipt.');
  return data;
}

const desk = mountLiveFleet({readReceipt,buy:buyTrip,receiptUrl,async submit(command) {
  const view = liveCommand(command);
  if (!view) return;
  desk.setBusy(true);
  try { await desk.run(view,()=>{},command); }
  finally { desk.setBusy(false); }
}});
