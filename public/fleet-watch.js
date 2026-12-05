// One timer owns the deadline and cadence. A late or slow scan never creates a backlog.
export function startFleetWatch(poll, changed) {
  const startedAt = Date.now();
  const durationMs = 10 * 60_000;
  const state = { status:'watching', elapsedMs:0, polling:false, updates:0, lastAt:null, error:'' };
  let nextAt = startedAt;

  function publish() {
    if (state.status === 'watching') state.elapsedMs = Math.min(durationMs, Date.now() - startedAt);
    changed({...state});
  }
  function stop(status = 'stopped') {
    if (state.status !== 'watching') return;
    clearInterval(timer);
    state.elapsedMs = Math.min(durationMs, Date.now() - startedAt);
    state.status = status;
    publish();
  }
  async function tick() {
    const now = Date.now();
    if (now >= startedAt + durationMs) return stop('complete');
    if (state.polling || now < nextAt) return publish();
    nextAt = now + 6000;
    state.polling = true;
    publish();
    try {
      state.lastAt = await poll();
      state.updates++;
      state.error = '';
    } catch (error) {
      state.error = error?.message || 'Fleet scan failed.';
    } finally {
      state.polling = false;
      publish();
    }
  }
  const timer = setInterval(tick, 1000);
  void tick();
  return stop;
}
