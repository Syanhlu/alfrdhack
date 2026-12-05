import { verifiedHistory } from '../carrier/history.mjs';
import { piOrigin } from './pi-origin.mjs';

export async function readVerifiedFleetHistory() {
  const token = process.env.STRAWBERRY_TOKEN;
  if (!token || token.length < 32) throw Error('Missing carrier credentials.');
  const response = await fetch(piOrigin() + '/v1/fleet/history', {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Error('Carrier history unavailable.');
  return verifiedHistory(await response.json(), process.env.STRAWBERRY_PUBLIC_KEY);
}
