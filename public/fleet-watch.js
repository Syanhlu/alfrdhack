// Only one fleet read can be in flight, including across a tab hide/show.
export function startFleetWatch(poll, changed) {
  const state = { active:false, polling:false, updates:0, lastAt:null, error:'' };
  let timer, nextAt=0;
  const publish = () => changed({...state});

  function schedule() {
    clearTimeout(timer);
    if (state.active && !state.polling) timer=setTimeout(tick,Math.max(0,nextAt-Date.now()));
  }
  async function tick() {
    state.polling=true;
    nextAt=Date.now()+6000;
    publish();
    try {
      state.lastAt=await poll();
      state.updates++;
      state.error='';
    } catch (error) {
      state.error=error?.message || 'Fleet scan failed.';
    } finally {
      state.polling=false;
      publish();
      schedule();
    }
  }
  return {
    setActive(active, waitForNext=false) {
      if (state.active===active) return;
      state.active=active;
      if (active && !state.polling) nextAt=Date.now()+(waitForNext?6000:0);
      publish();
      schedule();
    },
  };
}
