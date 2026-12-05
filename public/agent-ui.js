const byId = id => document.getElementById(id);
const phases = { start: 'Running', done: 'Done', pending: 'Pending', error: 'Failed' };
const symbols = { start: '›', done: '✓', pending: '◷', error: '!' };
const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC',
});
const duration = ms => ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s';

function receiptLink(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://explorer.solana.com' || url.searchParams.get('cluster') !== 'devnet'
        || !/^\/tx\/[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(url.pathname)) return null;
    const a = document.createElement('a');
    a.href = url.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'View devnet receipt ↗';
    return a;
  } catch { return null; }
}

function textNode(tag, text, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

export function mountAgentConsole({ run, onBusy }) {
  const form = byId('agent-form');
  const input = byId('agent-command');
  const result = byId('agent-response');
  const events = byId('agent-events');
  const state = byId('agent-state');
  const graph = byId('agent-workflow');
  const shortcuts = [...byId('agent-console').querySelectorAll('[data-command]')];
  const graphNodes = new Map([...graph.querySelectorAll('[data-node]')].map(el => [el.dataset.node, el]));
  const routes = byId('agent-routes');
  const points = { agent: [15,50], carrier: [50,24], wallet: [50,76], chain: [85,76], report: [85,24] };
  function routeBetween(from, to) {
    const [x1, y1] = points[from], [x2, y2] = points[to];
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const mid = (x1 + x2) / 2;
    path.setAttribute('d', 'M' + x1 + ' ' + y1 + ' H' + mid + ' V' + y2 + ' H' + x2);
    path.dataset.from = from;
    path.dataset.to = to;
    routes.append(path);
    return path;
  }
  let busy = false;
  state.dataset.state = 'ready';

  function showResult(answer) {
    result.replaceChildren(textNode('p', answer.message));
    if (answer.liveFleet) {
      const liveLink = textNode('a', 'View live request and readings');
      liveLink.href = '#live-fleet'; result.append(liveLink);
    }
    const link = receiptLink(answer.explorerUrl);
    if (link) result.append(link);
    if (!answer.draft) return;
    const draft = [answer.subject && 'Subject: ' + answer.subject, answer.draft].filter(Boolean).join('\n\n');
    const letter = textNode('pre', draft, 'agent-draft');
    const copy = textNode('button', 'Copy draft', 'draft-copy');
    copy.type = 'button';
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(draft); copy.textContent = 'Copied'; }
      catch {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(letter);
        selection.removeAllRanges();
        selection.addRange(range);
        copy.textContent = 'Draft selected for copying';
      }
    };
    result.append(letter, copy);
  }

  async function submit(text, { automatic = false } = {}) {
    const command = String(text ?? '').trim();
    if (!command || busy) return;
    busy = true; onBusy?.(true);
    byId('agent-submit').disabled = true;
    input.readOnly = true;
    for (const btn of shortcuts) btn.disabled = true;
    if (!automatic) input.value = command;
    const started = Date.now();
    const rows = [];
    const active = new Map();
    let lastPhase = 'done';
    let lastState = '';
    byId('agent-output').hidden = false;
    byId('agent-trace').open = true;
    byId('agent-request').textContent = (automatic ? 'Automatic check · ' : 'Command · ') + command;
    result.replaceChildren();
    byId('agent-transfer').hidden = true;
    events.replaceChildren();
    for (const node of graphNodes.values()) {
      delete node.dataset.phase;
      node.removeAttribute('aria-label');
      node.removeAttribute('title');
    }
    routes.replaceChildren();
    let previousNode = 'agent';
    let currentRoute;
    state.dataset.state = 'working';
    state.textContent = 'Working';
    byId('diagram-state').textContent = 'Running command';

    function updateTimes(now) {
      const total = Math.max(1, now - started);
      byId('agent-timing').textContent = rows.length + (rows.length === 1 ? ' event' : ' events') + ' · ' + duration(total);
      for (const row of rows) {
        const start = Math.max(0, row.from - started);
        const end = Math.max(start, (row.until ?? now) - started);
        row.bar.style.left = Math.min(100, start / total * 100) + '%';
        row.bar.style.width = Math.min(100 - Math.min(100, start / total * 100), (end - start) / total * 100) + '%';
        row.time.textContent = duration(end - start);
      }
    }

    function emit(event) {
      if (!graphNodes.has(event.node) || !Object.hasOwn(phases, event.phase)) return;
      const { node, phase, proof } = event;
      if (node === 'chain' && phase === 'done' && Number.isSafeInteger(proof?.slot)
          && proof.buyerDebit === '0.01' && proof.carrierCredit === '0.01') {
        byId('buyer-debit').textContent = '−' + proof.buyerDebit + ' devnet USDC';
        byId('carrier-credit').textContent = '+' + proof.carrierCredit + ' devnet USDC';
        byId('transfer-slot').textContent = 'Slot ' + proof.slot.toLocaleString('en-GB');
        byId('transfer-fee').textContent = Number.isSafeInteger(proof.feeLamports)
          ? 'Network fee ' + proof.feeLamports.toLocaleString('en-GB') + ' lamports' : '';
        byId('agent-transfer').hidden = false;
      }
      const at = Number.isFinite(event.at) ? event.at : Date.now();
      // Each row shows its position in the run. A closing event also shows its measured step duration.
      const prior = active.get(node);
      if (prior) { prior.until = at; active.delete(node); }
      const item = document.createElement('li');
      item.className = 'trace-row';
      item.dataset.node = node;
      item.dataset.phase = phase;
      const stamp = textNode('time', clock.format(at));
      stamp.dateTime = new Date(at).toISOString();
      stamp.title = stamp.dateTime;
      stamp.setAttribute('aria-label', stamp.textContent + ' UTC');
      const body = document.createElement('div');
      const headline = textNode('div', '', 'trace-item-head');
      const symbol = textNode('b', symbols[phase], 'trace-symbol');
      symbol.setAttribute('aria-hidden', 'true');
      headline.append(symbol, textNode('span', phases[phase] + '. ', 'sr-only'), textNode('span', event.label));
      body.append(headline);
      const link = receiptLink(event.explorerUrl);
      if (event.detail || link) {
        const detail = textNode('p', event.detail || '', 'trace-detail');
        if (link) detail.append(link);
        body.append(detail);
      }
      const timing = textNode('span', '', 'trace-graph');
      const track = textNode('span', '', 'trace-track');
      track.setAttribute('aria-hidden', 'true');
      const bar = document.createElement('i');
      track.append(bar);
      const time = textNode('span', '', 'trace-duration');
      timing.append(track, time);
      item.append(stamp, body, timing);
      const following = events.scrollHeight - events.scrollTop - events.clientHeight < 8;
      events.append(item);
      const row = { from: phase === 'start' ? at : (prior?.from ?? at), until: phase === 'start' ? null : at, bar, time };
      rows.push(row);
      if (phase === 'start') active.set(node, row);
      graphNodes.get(node).dataset.phase = phase;
      const description = graphNodes.get(node).textContent.trim() + ' · ' + phases[phase];
      graphNodes.get(node).setAttribute('aria-label', description);
      graphNodes.get(node).title = description;
      if (phase === 'start' && node !== previousNode) {
        currentRoute = routeBetween(previousNode, node);
        previousNode = node;
      }
      if (currentRoute?.dataset.to === node) currentRoute.dataset.phase = phase;
      lastState = event.label;
      byId('diagram-state').textContent = event.label;
      if (phase !== 'start') lastPhase = phase;
      updateTimes(at);
      if (following) events.scrollTop = events.scrollHeight;
    }

    updateTimes(started);
    const ticker = window.setInterval(() => updateTimes(Date.now()), 150);
    try {
      const answer = await run(command, emit);
      showResult(answer);
    } catch (err) {
      emit({ node: 'agent', phase: 'error', label: 'Command failed', at: Date.now() });
      showResult({ message: err?.message || 'The agent could not complete this command.' });
    } finally {
      window.clearInterval(ticker);
      const ended = Date.now();
      for (const row of active.values()) row.until = ended;
      updateTimes(ended);
      const finalState = { done: ['complete','Complete'], error: ['error','Needs attention'], pending: ['pending','Pending'] }[lastPhase];
      [state.dataset.state, state.textContent] = finalState;
      byId('diagram-state').textContent = lastState || finalState[1];
      byId('agent-submit').disabled = false;
      input.readOnly = false;
      for (const btn of shortcuts) btn.disabled = false;
      busy = false; onBusy?.(false);
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (input.value.trim()) submit(input.value);
    else input.focus();
  });
  for (const btn of shortcuts) btn.addEventListener('click', () => submit(btn.dataset.command));
  return { submit };
}
