const gate=document.getElementById('seller-gate'), desk=document.getElementById('live-fleet');
const form=document.getElementById('seller-signin'), password=form.elements.password;
const submit=form.querySelector('button'), message=document.getElementById('seller-message');
const signout=document.getElementById('seller-signout');

function loginForm(note='',error=false) {
  gate.hidden=false; desk.hidden=true; signout.hidden=true;
  password.disabled=false; submit.disabled=false;
  message.textContent=note; message.toggleAttribute('data-error',error);
}

function session(method='GET',body) {
  return fetch('/api/seller-session',{method,cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000),
    ...(body ? {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
}

form.addEventListener('submit',async event=>{
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled=true; password.disabled=true;
  message.textContent='Signing in…'; message.removeAttribute('data-error');
  try {
    const res=await session('POST',{password:password.value});
    if (res.ok) { location.reload(); return; }
    password.value=''; loginForm(res.status===401 ? 'That password didn’t match. Try again.' : 'Sign-in is unavailable. Try again shortly.',true);
    password.focus();
  } catch { loginForm('Couldn’t reach the seller console. Try again.',true); }
});

signout.addEventListener('click',async()=>{
  signout.disabled=true;
  try {
    const res=await session('DELETE');
    if (!res.ok) throw Error();
    desk.hidden=true; location.reload();
  } catch {
    signout.disabled=false; signout.textContent='Retry sign out';
    signout.setAttribute('aria-label','Sign-out failed. Retry sign out.');
  }
});

// A page restored from browser history must authenticate again before showing previous readings.
window.addEventListener('pagehide',()=>{desk.hidden=true;});
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload();});

async function openConsole() {
  try {
    const res=await session();
    if (res.status===401) { loginForm(); return; }
    if (!res.ok) throw Error();
    if ((await res.json()).authenticated!==true) { loginForm(); return; }
    gate.hidden=true; desk.hidden=false; signout.hidden=false;
    const [{mountLiveFleet}]=await Promise.all([
      import('./live-fleet.js'),import('./fleet-reports.js'),import('./fleet-map.js'),import('./fleet-memos.js')
    ]);
    const monitor=mountLiveFleet({submit:()=>monitor.run('fleet')});
    document.addEventListener('visibilitychange',async()=>{
      if (document.hidden) return;
      try {
        const res=await session();
        if (res.status===401 || (res.ok && (await res.json()).authenticated!==true)) {
          desk.hidden=true; location.reload();
        }
      } catch { /* Requests for readings also require a current session. */ }
    });
  } catch { loginForm('Couldn’t open the seller console. Try signing in again.',true); }
}
openConsole();
