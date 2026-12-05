import { decodeFleetMemos } from './fleet-memo-codec.mjs';

const root = document.getElementById('memo-display');
root.innerHTML = `
  <header class="hex-head"><div><h2>Inside the wallet message</h2><p class="hex-status" role="status">Listening for a fleet request…</p></div>
    <button class="hex-replay" type="button" disabled>↻ Replay conversion</button></header>
  <div class="hex-flow">
    <div class="hex-stage"><h3>Sender text</h3><samp class="hex-value">—</samp><span class="hex-track"><i></i></span></div>
    <div class="hex-stage"><h3>Text as hex bytes</h3><samp class="hex-value hex-wire">—</samp><span class="hex-track"><i></i></span></div>
    <div class="hex-stage"><h3>Decoded by the receiver</h3><samp class="hex-value">—</samp><span class="hex-track"><i></i></span></div>
  </div>
  <div class="hex-foot"><span class="hex-note" data-map></span><a data-request hidden target="_blank" rel="noopener noreferrer">Request on Explorer ↗</a></div>
  <div class="hex-foot" data-reply hidden><div><p class="hex-note" data-check></p><code class="hex-digest"></code></div>
    <a data-receipt hidden target="_blank" rel="noopener noreferrer">Reply on Explorer ↗</a></div>`;
const $ = s => root.querySelector(s);
const stages = [...root.querySelectorAll('.hex-stage')], values=stages.map(s=>s.querySelector('samp')), bars=stages.map(s=>s.querySelector('i'));
const replay=$('button'), status=$('.hex-status'), mapping=$('[data-map]');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const utf8=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
let packet, frame, timer, inView=false, played=false, previous='', busy=false, watchUntil=0;

function link(selector,signature) {
  const el=$(selector);
  if (typeof signature==='string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) {
    el.href='https://explorer.solana.com/tx/'+signature+'?cluster=devnet'; el.hidden=false;
  } else {el.removeAttribute('href');el.hidden=true;}
}

function draw(encoded,decoded) {
  const {letters,bytes,ends,confirmed}=packet;
  values[1].textContent=bytes.slice(0,ends[encoded]).join(' ');
  // Show only complete UTF-8 characters while revealing the confirmed memo's actual bytes.
  values[2].textContent=decoded ? decoder.decode(Uint8Array.from(bytes.slice(0,ends[decoded]),pair=>Number.parseInt(pair,16))) : confirmed ? '…' : 'Awaiting confirmation';
  [1,encoded/letters.length,decoded/letters.length].forEach((fraction,i)=>{bars[i].style.transform='scaleX('+fraction+')';});
  const stage=encoded<letters.length ? 0 : decoded<letters.length && confirmed ? 1 : confirmed ? 2 : 1;
  stages.forEach((s,i)=>s.toggleAttribute('data-active',i===stage));
  const cursor=decoded>0 && decoded<letters.length ? decoded-1 : encoded>0 && encoded<letters.length ? encoded-1 : 0;
  const char=letters[cursor]===' ' ? 'space' : '“'+letters[cursor]+'”';
  mapping.textContent=char+' ⇄ '+bytes.slice(ends[cursor],ends[cursor+1]).join(' ')+' · '+bytes.length+' message bytes';
}
function animate() {
  if (!packet) return;
  cancelAnimationFrame(frame); played=true;
  const n=packet.letters.length, final=packet.confirmed?n:0;
  if(reduced.matches || !inView){draw(n,final);return;}
  let start,prev='';
  function tick(now) {
    start??=now;
    const phase=(now-start)/1650;
    const encoded=Math.min(n,Math.floor(n*phase));
    const decoded=packet.confirmed ? Math.min(n,Math.floor(n*Math.max(0,phase-1.18))) : 0;
    const key=encoded+'/'+decoded;
    if(prev!==key){draw(encoded,decoded);prev=key;}
    if(encoded<n || decoded<final) frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);
}
function clearPacket() {
  cancelAnimationFrame(frame);packet=null;played=false;previous='';
  replay.disabled=true;mapping.textContent='';link('[data-request]',null);
  values.forEach(v=>v.textContent='—');stages.forEach(s=>s.removeAttribute('data-active'));bars.forEach(b=>b.style.transform='scaleX(0)');
}
async function show(ex) {
  const fingerprint=ex?.fingerprint;
  $('[data-reply]').hidden=!fingerprint;
  if(fingerprint) {
    $('[data-check]').textContent=fingerprint.verified ? 'Reply fingerprint · Pi readings matched' : 'Reply fingerprint · waiting for a match';
    $('.hex-digest').textContent=fingerprint.hex;
    link('[data-receipt]',fingerprint.signature);
  }
  if (!ex?.request.length) {clearPacket();status.textContent=ex?'Waiting for the agent to prepare its memo…':'Waiting for the first wallet request.';return;}
  const confirmed=ex.request.every(p=>p.confirmed);
  const key=ex.id+':'+confirmed+':'+ex.request.map(p=>p.memo).join('|');
  status.textContent=ex.status==='failed' ? 'Exchange stopped. Showing the available request bytes.' :
    confirmed ? 'Confirmed Solana request · replay the bytes recorded on devnet.' : 'Encoding the wallet request · waiting for Solana confirmation.';
  if (key===previous) return;
  clearPacket();
  const {kind,payload,messageHex}=await decodeFleetMemos(ex.request.map(p=>p.memo),{includeMessageHex:true});
  if(kind!=='request'||payload.requestId!==ex.id) throw Error('Wrong memo');
  const bytes=messageHex.match(/../g),letters=Array.from(payload.message),ends=[0];
  for (const letter of letters) ends.push(ends.at(-1)+utf8.encode(letter).length);
  packet={bytes,letters,ends,confirmed}; previous=key;
  values[0].textContent=payload.message; link('[data-request]',ex.request[0].signature);
  replay.disabled=false;
  if(inView) animate(); else draw(letters.length,confirmed?letters.length:0);
}
replay.addEventListener('click',animate);
new IntersectionObserver(([entry])=>{
  inView=entry.isIntersecting;
  if(inView && !played) animate();
  else if(!inView && packet){cancelAnimationFrame(frame);draw(packet.letters.length,packet.confirmed?packet.letters.length:0);}
}).observe(root);
async function update() {
  if (busy || document.hidden) return;
  clearTimeout(timer);busy=true;let interval=inView ? 3500 : 12000;
  try {
    const res=await fetch('/api/memo-display',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!res.ok) throw Error('Unavailable');
    const {exchange}=await res.json();
    await show(exchange);
    if(exchange?.status==='publishing' || Date.now()<watchUntil) interval=1000;
  } catch {
    status.textContent=packet?'Update unavailable · showing the last received request.':'Couldn’t read the wallet memo. Retrying…';
  } finally {busy=false;if(!document.hidden)timer=setTimeout(update,interval);}
}
document.addEventListener('click',event=>{
  if(event.target.closest?.('#memo-publish')){
    watchUntil=Date.now()+45000; clearTimeout(timer);timer=setTimeout(update,350);
  }
});
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)update();});
update();
