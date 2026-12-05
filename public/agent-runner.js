// Spending commands use a small, explicit grammar. Free-form questions only read data.
const buyVerb = /\b(?:buy|purchase|pay|unlock)\b/;
const buyForm = /^(?:please )?(?:buy|purchase|pay for|unlock) (?:me )?(?:the |a |an )?(?:(?:signed |temperature |full |trip )*(?:report|feed|access) (?:for |on |to )?(?:the )?target|target(?:'s)? (?:signed |temperature |full |trip )*(?:report|feed|access))(?: please)?[.!]?$/;
const aliases = {
  'TRK-042': ['strawberry', 'strawberries', 'berries'],
  'TRK-018': ['leafy greens', 'greens'],
  'TRK-067': ['table grapes', 'grapes', 'grape'],
};
const help = 'Try “Check all trucks”, “Buy the report for truck 42”, “Show the receipt for truck 42”, or “Draft a carrier email”.';
const price = '0.01 test USDC';
const pendingMessage = 'The payment outcome is still unconfirmed. Ask me to check the receipt again.';
const escapeRegex = word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function interpret(input, trips, selected) {
  let text = String(input ?? '').toLowerCase().trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  if (/\b(strawberry|strawberries|berries)\b/.test(text)
      && trips.filter(t => t.cargo.toLowerCase() === 'strawberries').length > 1
      && !/\b(?:truck|trk|trip|shipment)[ #-]*0*\d+\b/.test(text)) {
    return { message: 'Several trucks carry strawberries. Name a truck number, or ask which strawberry load to inspect first.' };
  }
  const ids = new Set();
  function mark(id) {
    ids.add(id);
    return 'target';
  }
  text = text.replace(/\b(?:the )?(?:selected|current|this)(?: truck| trip| shipment)?\b/g, () => mark(selected.id));
  for (const trip of trips) {
    const n = Number(trip.id.split('-').at(-1));
    const names = [...(aliases[trip.id] || []), trip.cargo].map(escapeRegex);
    const pattern = new RegExp('\\b(?:' + ['(?:trk|truck|trip|shipment)[ #\\-]*0*' + n, '0*' + n, ...names].join('|') + ')\\b', 'gi');
    text = text.replace(pattern, () => mark(trip.id));
  }
  const fleet = /\b(fleet|all|every|each|both|trucks|shipments|loads|trips|which)\b/.test(text);
  const unknownTarget = /\b(?:trk|truck|trip|shipment)[ #\-]*\d+\b/.test(text);
  if (ids.size > 1 || unknownTarget) return { message: 'Please name one listed truck, or ask me to check the whole fleet. No purchase was made.' };
  const id = [...ids][0] || selected.id;
  const buyText = text.replace(/ and (?:then )?(?:draft|prepare|write) (?:a |the )?carrier (?:email|message)[.!]?$/, '');
  if (/\bmonitor\b.*\buntil delivery\b/.test(text)) {
    return { message: 'Journey monitoring is available for trucks 71 and 72. Name one truck, for example “Monitor truck 72 until delivery”.' };
  }
  if (buyForm.test(buyText) && ids.size === 1 && !fleet) return { task: 'buy', id, withDraft: text !== buyText };
  if (/\b(price|cost|fee|much)\b/.test(text)) return { message: trips.find(t => t.id === id)?.accessMode === 'included'
    ? id + ' includes monitoring through delivery with freight.' : trips.find(t => t.id === id)?.accessMode === 'paid' ? id + ' monitoring costs ' + price + ' once through delivery. New readings use the same purchase.'
    : 'A paid report costs ' + price + ' once. Reading it again uses the original receipt.' };
  if (/\b(receipt|payment status|transaction|did .*pay|already paid)\b/.test(text)) return fleet ? { message: 'Which truck’s payment receipt should I look up?' } : { task: 'receipt', id };
  if (buyVerb.test(text)) return { message: 'No purchase was made. To spend demo funds, name one trip in a direct instruction, such as “Buy the report for truck 42”.' };
  if (/\b(send|mail it)\b/.test(text)) return { message: 'I can prepare a carrier email for review. Ask me to draft one for a truck.' };
  if (/\b(draft|write|prepare|compose|email)\b/.test(text)) return fleet ? { message: 'Which truck needs a carrier email?' } : { task: 'draft', id };
  if (/\b(verify|signed|authenticate|report)\b/.test(text)) return fleet ? { message: 'Which truck’s signed report should I verify?' } : { task: 'verify', id };
  if (/\b(check|scan|monitor|inspect|show|temperature|temp|warm|stale|cold|alerts?|risks?|status|doing|issues?|problems?|attention|flagged)\b/.test(text)) {
    const filter = /\b(attention|flagged|alerts?|risks?|issues?|problems?)\b/.test(text) ? 'exceptions' : text.match(/\b(stale|warm|cold)\b/)?.[0];
    return { task: fleet ? 'fleet' : 'check', id, filter };
  }
  return { message: help + ' No purchase was made.' };
}

function describe(trip) {
  const measurement = trip.samples.at(-1);
  const condition = { stale: 'stale reading', normal: 'in range', warm: 'above range', cold: 'below range' }[trip.status];
  const time = new Date(measurement.at).toISOString().slice(11,16);
  return trip.id + ' (' + trip.cargo + ') ' + measurement.temp.toFixed(1) + '°C at ' + time + ' UTC, ' + condition + '.';
}

export function makeAgentRunner(deps) {
  return async function run(text, emit) {
    const event = (node, phase, label, detail, explorerUrl) => emit({ node, phase, label, detail, explorerUrl, at: Date.now() });
    let active = 'agent', explorerUrl, paymentRecorded = false, outcomeUncertain = false;
    function start(node, label, detail) {
      active = node;
      event(node, 'start', label, detail);
    }
    const done = (label, detail) => event(active, 'done', label, detail, explorerUrl);
    const finish = (message, extra) => {
      event('agent', 'done', 'Run complete', message, explorerUrl);
      return { message, explorerUrl, ...extra };
    };
    try {
      start('agent', 'Reading your request');
      const {task, id, message, withDraft, filter} = interpret(text, deps.getTrips(), deps.getSelected());
      if (!task) return finish(message);
      done('Action selected', task === 'fleet' ? 'All demo shipments' : id);
      if (task !== 'fleet') deps.select(id);
      if (['fleet','check','draft'].includes(task)) {
        start('carrier', 'Reading carrier previews', 'GET /api/trips');
        const trips = await deps.fetchTrips();
        const trip = trips.find(t => t.id === id);
        if (!trip) throw Error('This shipment is unavailable in the carrier feed.');
        done('Carrier previews received', trips.length + ' simulated shipments');
        if (task === 'draft') {
          start('agent', 'Drafting carrier email', trip.carrier);
          const email = await deps.draft(trip);
          return finish('Draft ready for ' + trip.carrier + ' about ' + id + '.', email);
        }
        if (task === 'check') return finish(describe(trip) + ' Target ' + trip.range.join('–') + '°C.');
        const relevant = filter ? trips.filter(t => filter === 'exceptions' ? t.status !== 'normal' : t.status === filter) : trips;
        return finish(relevant.length ? relevant.map(describe).join('\n') : 'No shipments match that condition in the carrier preview.');
      }

      function remember(receipt) {
        if (receipt?.status === 'unavailable') throw Error(receipt.message || 'The payment service is unavailable.');
        if (receipt?.tripId !== id) throw Error('The payment response could not be matched to this trip.');
        deps.onReceipt(id, receipt);
        if (typeof receipt.signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(receipt.signature)) {
          explorerUrl = 'https://explorer.solana.com/tx/' + receipt.signature + '?cluster=devnet';
        }
        return receipt;
      }
      if (deps.getTrips().find(t => t.id === id)?.accessMode === 'included') {
        start('carrier', 'Checking included access', 'GET /api/access · ' + id);
      } else {
        start('wallet', 'Looking up the trip receipt', 'GET /api/access · ' + id);
      }
      let receipt = remember(await deps.receipt(id));
      let submitted = false;
      let reused = receipt.status === 'confirmed';
      done('Receipt lookup complete', receipt.status);
      if (receipt.status === 'included') {
        if (task === 'receipt') return finish(id + ' includes the history with freight. No payment is due.');
        start('report', 'Opening the included carrier history', 'Checking the carrier signature. No payment is due.');
        const report = await deps.verify(id);
        if (report?.id !== id) throw Error('The carrier history belongs to another truck.');
        done('Included carrier history verified', report.samples.length + ' readings');
        const email = withDraft ? await deps.draft(report) : {};
        return finish('Opened the included history for ' + id + '. ' + describe(report), { ...email, verifiedTrip: report });
      }
      if (task === 'buy' && ['locked', 'confirmed'].includes(receipt.status)) {
        start('agent', 'Waiting for operator review', receipt.status === 'confirmed' ? 'Existing receipt · no additional charge' : 'Maximum data price ' + price);
        if (!await deps.review(id, receipt)) return finish('Review cancelled. No payment was requested.', { cancelled: true });
        done('Operator approved report access');
      }
      if (receipt.status === 'locked' && task === 'buy') {
        start('wallet', 'Requesting the trip payment', 'POST /api/access · buyer → carrier · ' + price);
        submitted = true;
        outcomeUncertain = true;
        deps.onReceipt(id, { tripId: id, status: 'pending', message: 'Checking this trip’s payment outcome.' });
        try {
          receipt = await deps.buy(id);
        } catch {
          // The request may have reached the wallet. Reconcile through reads only.
          receipt = { tripId: id, status: 'pending' };
        }
        receipt = remember(receipt);
        outcomeUncertain = receipt.status === 'pending';
        reused = receipt.reused === true;
        if (receipt.status === 'confirmed') done(reused ? 'Existing receipt returned' : 'Wallet returned a confirmed receipt', price);
      }
      if (receipt.status === 'pending') {
        outcomeUncertain = true;
        event('wallet', 'pending', 'Waiting for the original payment', pendingMessage, explorerUrl);
        for (let attempt = 0; attempt < 2; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 750));
          start('wallet', 'Checking existing payment', 'Read-only receipt lookup ' + (attempt + 1));
          const check = await deps.receipt(id);
          if (check?.status !== 'locked' || check.tripId !== id) receipt = remember(check);
          if (receipt.status !== 'pending') {
            outcomeUncertain = false;
            done('Receipt status received', receipt.status);
            break;
          }
          event('wallet', 'pending', 'Receipt is still pending', pendingMessage);
        }
        if (receipt.status === 'pending' || receipt.status === 'locked') return { message: pendingMessage, explorerUrl, recheck: true };
      }
      if (receipt.status === 'locked') return finish('No purchase is recorded for ' + id + '. To unlock its report, ask “Buy the report for ' + id + '”.');
      if (receipt.status !== 'confirmed' || !explorerUrl) throw Error(receipt.message || 'A confirmed payment receipt is unavailable.');
      paymentRecorded = true;
      start('chain', 'Checking Solana devnet', 'Reading the finalized transaction and both token balances.');
      const proof = await deps.chain(receipt.signature);
      if (proof.status === 'pending') {
        const pending = 'The payment service has recorded the purchase. Solana’s finalized transaction is still unavailable. Check the receipt again.';
        event('chain', 'pending', 'Awaiting finalized proof', pending, explorerUrl);
        return { message: pending, explorerUrl, recheck: true };
      }
      if (proof.status !== 'finalized' || !Number.isSafeInteger(proof.slot) || proof.buyerDebit !== '0.01' || proof.carrierCredit !== '0.01') throw Error('The on-chain balances did not match the expected trip purchase.');
      const fee = Number.isSafeInteger(proof.feeLamports) ? ' · fee ' + proof.feeLamports + ' lamports' : '';
      const confirmedAt = Number.isFinite(proof.blockTime) ? ' · recorded ' + new Date(proof.blockTime * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC') : '';
      emit({
        node: 'chain', phase: 'done', at: Date.now(), explorerUrl,
        label: 'Transfer verified at slot ' + proof.slot,
        detail: 'Buyer debit ' + price + ' · carrier credit ' + price + fee + confirmedAt,
        proof: { slot: proof.slot, buyerDebit: proof.buyerDebit, carrierCredit: proof.carrierCredit, feeLamports: proof.feeLamports, blockTime: proof.blockTime },
      });
      const summary = reused || !submitted ? 'Verified the existing receipt for ' + id + ' (' + price + ').' : 'Verified the ' + price + ' payment for ' + id + '.';
      if (task === 'receipt') return finish(summary);
      start('report', 'Verifying the carrier signature', 'GET /api/feed · checking the signed readings with the carrier public key.');
      const report = await deps.verify(id);
      if (report?.id !== id) throw Error('The verified report belongs to another trip.');
      done('Signed report verified', report.samples.length + ' temperature readings');
      const result = summary + ' The carrier signature verified. ' + describe(report);
      if (withDraft) {
        start('agent', 'Drafting carrier email', report.carrier);
        return finish(result + ' A carrier email is ready for review.', { ...await deps.draft(report, receipt), verifiedTrip: report });
      }
      return finish(result, { verifiedTrip: report });
    } catch (error) {
      const why = error instanceof Error ? error.message : 'The service could not complete this action.';
      const message = paymentRecorded ? 'The payment has a receipt. ' + why : outcomeUncertain ? why + ' ' + pendingMessage : why;
      event(active, 'error', 'Action stopped', message, explorerUrl);
      return { message, explorerUrl, recheck: paymentRecorded || outcomeUncertain };
    }
  };
}
