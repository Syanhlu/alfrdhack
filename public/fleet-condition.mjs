export function fleetCondition(sample) {
  if (!sample || !Number.isFinite(sample.temp) || !['open','closed'].includes(sample.door)) {
    return {level:'unknown',label:'Awaiting reading'};
  }
  if (sample.door === 'open') return {level:'yellow',label:'Door open'};
  if (sample.temp < 0 || sample.temp > 6) return {level:'red',label:'Out of range'};
  return {level:'green',label:'In range'};
}
