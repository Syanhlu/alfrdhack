import { createPrivateKey, createPublicKey, sign } from 'node:crypto';

// Replay the same fictional trip snapshot on every visit.
export const asOf = '2026-12-05T12:00:00.000Z';
const minute = 60_000;

export function readingStatus({ at, temp }, [min, max], now = asOf) {
  if (Date.parse(now) - Date.parse(at) > 15 * minute) return 'stale';
  if (temp > max) return 'warm';
  if (temp < min) return 'cold';
  return 'normal';
}

function demoTrip(details, minutesAgo, temperatures, doors) {
  const samples = temperatures.map((temp, index) => {
    const age = minutesAgo + (temperatures.length - index - 1) * 5;
    const sample = { at: new Date(Date.parse(asOf) - age * minute).toISOString(), temp };
    if (doors) sample.door = doors[index];
    return sample;
  });
  const latest = samples.at(-1);
  return {
    ...details, samples, sampledAt: latest.at, status: readingStatus(latest, details.range),
  };
}

export const trips = [
  demoTrip({
    id: 'TRK-042', name: 'Truck 42', cargo: 'Strawberries',
    origin: 'Maidstone', destination: 'New Covent Garden Market',
    carrier: 'Weald Refrigerated Transport', range: [2, 6],
  }, 1, [3.4, 3.5, 3.4, 3.6, 3.6, 3.8, 4.2, 4.9, 5.8, 6.6, 7.2, 7.8]),
  demoTrip({
    id: 'TRK-018', name: 'Truck 18', cargo: 'Leafy greens',
    origin: 'Spalding', destination: 'New Spitalfields Market',
    carrier: 'Fenland Cargo', range: [1, 5],
  }, 2, [3.1, 3.2, 3.0, 2.9, 3.0, 3.2, 3.4, 3.3, 3.2, 3.3, 3.1, 3.2]),
  demoTrip({
    id: 'TRK-067', name: 'Truck 67', cargo: 'Table grapes',
    origin: 'Tilbury', destination: 'Western International Market',
    carrier: 'Thames Chilled Freight', range: [0, 4],
  }, 34, [2.6, 2.5, 2.3, 2.4, 2.2, 2.4, 2.5, 2.3, 2.2, 2.1, 2.3, 2.4]),
  demoTrip({
    id: 'TRK-071', name: 'Truck 71', cargo: 'Strawberries',
    origin: 'Faversham', destination: 'New Covent Garden Market',
    carrier: 'East Kent Cold Transport', range: [0, 6], accessMode: 'included',
    eta: '2026-12-05T12:10:00.000Z', snapshotAt: asOf,
  }, 1, [4.2, 4.2, 4.1, 4.2, 4.1, 4.2, 4.1, 4.2, 4.2, 8.3, 8.1, 7.8],
  Array.from({ length: 12 }, (_, i) => i === 9 ? 'open' : 'closed')),
  demoTrip({
    id: 'TRK-072', name: 'Truck 72', cargo: 'Strawberries',
    origin: 'Wisbech', destination: 'New Covent Garden Market',
    carrier: 'Fenland Produce Haulage', range: [0, 6], accessMode: 'paid',
    eta: '2026-12-05T12:15:00.000Z', snapshotAt: asOf,
  }, 1, [4.4, 4.4, 4.4, 4.4, 4.8, 5.3, 5.7, 6.1, 6.5, 6.8, 7.2, 7.8],
  Array(12).fill('closed')),
];

export function signPayload(payload, signingKey = process.env.TRIP_SIGNING_KEY) {
  if (!signingKey) throw new Error('TRIP_SIGNING_KEY is missing');
  const key = createPrivateKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('TRIP_SIGNING_KEY must be Ed25519');
  return {
    signature: sign(null, Buffer.from(JSON.stringify(payload)), key).toString('base64'),
    publicKey: createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64'),
  };
}

export function signedReport(trip, signingKey) {
  const payload = { asOf, simulated: true, trip };
  return { ...payload, ...signPayload(payload, signingKey) };
}
