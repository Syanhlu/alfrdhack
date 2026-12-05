import { createHash, randomBytes, sign } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSensor } from './sensor.mjs';
import { from58 } from './solana-rpc.mjs';

export const dockTrips = ['TRK-081', 'TRK-072'];
export const arrivedAt = Date.parse('2026-12-05T12:07:00Z');
const intervalMs = 6000;
const count = 71;

// The signed summary is public. The Pi keeps the readings and their hash salt locally.
export function dockEvidence(trip, wallet, privateKey, directory, now) {
  if (!dockTrips.includes(trip) || now < arrivedAt) throw Error('Arrival unavailable');
  const file = join(directory, 'dock-v2-20261205-' + trip + '.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).evidence;
  const message = Buffer.alloc(87);
  message.write('CRDOCK02');
  message[8] = Number(trip.slice(4));
  message.writeBigUInt64LE(BigInt(arrivedAt / 1000), 9);
  const recipient = from58(wallet);
  if (recipient.length !== 32) throw Error('Invalid carrier wallet');
  recipient.copy(message, 17);
  const readings = [];
  message[49] = count;
  message.writeInt16LE(0, 51);
  message.writeInt16LE(60, 53);
  for (let i = 0; i < count; i++) {
    const at = arrivedAt - (count - 1 - i) * intervalMs;
    const reading = readSensor(trip, at);
    if (reading.tripId !== trip || Date.parse(reading.at) !== at || !Number.isFinite(reading.temp)) throw Error('Incomplete arrival record');
    if (reading.temp < 0 || reading.temp > 6) message[50]++;
    readings.push(reading);
  }
  const salt = randomBytes(32);
  createHash('sha256').update(salt).update(JSON.stringify(readings)).digest().copy(message, 55);
  const evidence = {message:message.toString('base64'), signature:sign(null,message,privateKey).toString('base64')};
  writeFileSync(file+'.tmp', JSON.stringify({readings, salt:salt.toString('hex'), evidence}), {mode:0o600,flush:true});
  renameSync(file+'.tmp',file);
  return evidence;
}
