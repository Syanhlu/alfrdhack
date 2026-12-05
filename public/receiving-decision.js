const minute = 60000;
const time = sample => Date.parse(sample.at);
const elapsed = (a, b) => (time(b) - time(a)) / minute;

function evidence(trip) {
  const samples = trip?.samples;
  if (!Array.isArray(samples) || samples.length < 3 || trip.status !== 'warm') return null;
  const last = samples.at(-1);
  if (!last) return null;
  const age = (Date.parse(trip.snapshotAt) - time(last)) / minute;
  if (!Number.isFinite(age) || age < 0 || age > 15 || last.at !== trip.sampledAt) return null;
  const limit = trip.range?.[1];
  if (!Number.isFinite(limit) || last.temp <= limit) return null;
  for (const [i, s] of samples.entries()) {
    if (!s || !Number.isFinite(s.temp) || !Number.isFinite(time(s)) || !['open', 'closed'].includes(s.door)) return null;
    // The case has a five-minute sampling interval. A missing sample breaks the trend.
    if (i && elapsed(samples[i - 1], s) !== 5) return null;
  }

  let rising = samples.length - 1;
  while (rising > 0 && samples[rising].temp > samples[rising - 1].temp
      && samples[rising].door === 'closed' && samples[rising - 1].door === 'closed') rising--;
  const riseMinutes = elapsed(samples[rising], last);
  if (riseMinutes >= 40) {
    let above = samples.length - 1;
    while (above > 0 && samples[above - 1].temp > limit) above--;
    const aboveMinutes = elapsed(samples[above], last);
    return { kind: 'rising', riseMinutes, aboveMinutes,
      reason: 'Return air rose from ' + samples[rising].temp.toFixed(1) + '°C to ' + last.temp.toFixed(1) + '°C over '
        + riseMinutes + ' minutes. All door readings in that period were closed. Above-limit readings span ' + aboveMinutes + ' minutes.' };
  }

  const opened = samples.findLastIndex(s => s.door === 'open');
  if (opened < 1 || opened >= samples.length - 1 || elapsed(samples[opened], last) > 15) return null;
  const peak = samples[opened];
  if (samples[opened - 1].temp > limit || peak.temp <= limit) return null;
  const cooling = samples.slice(opened + 1).every((s, i) => s.temp < samples[opened + i].temp);
  if (!cooling) return null;
  return { kind: 'cooling',
    reason: 'The door was open at the ' + peak.temp.toFixed(1) + '°C spike. Subsequent readings fell to '
      + last.temp.toFixed(1) + '°C with the door closed.' };
}

// Call after verifying both carrier signatures. The inputs are signed trip payloads from the same snapshot.
export function assessReceiving(firstTrip, secondTrip) {
  if (!firstTrip?.id || !secondTrip?.id || firstTrip.id === secondTrip.id || !firstTrip.destination
      || firstTrip.destination !== secondTrip.destination || firstTrip.cargo !== secondTrip.cargo
      || firstTrip.snapshotAt !== secondTrip.snapshotAt) return null;
  const first = evidence(firstTrip), second = evidence(secondTrip);
  if (!first || !second || first.kind === second.kind) return null;
  const firstRises = first.kind === 'rising';
  const [priority, other] = firstRises ? [firstTrip, secondTrip] : [secondTrip, firstTrip];
  const [rising, cooling] = firstRises ? [first, second] : [second, first];
  return {
    priorityId: priority.id, otherId: other.id, reason: rising.reason, otherReason: cooling.reason,
    riseMinutes: rising.riseMinutes, aboveMinutes: rising.aboveMinutes,
    action: 'Call ' + priority.carrier + ' about the cooling unit and inspect ' + priority.id + ' first on arrival.',
  };
}
