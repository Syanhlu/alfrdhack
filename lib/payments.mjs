import { createHash } from 'node:crypto';
import { trips } from './telemetry.mjs';

const sdp = 'https://sdp-api-devnet.solana.com';
export const payer = 'ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN';
const providerWalletId = 'privy_eb6tq0s42a31i2xh07lqczqy';
export const carrier = 'HoApr6V1uc8GiGXzkGDrBPNw3VKvMfkShUQjr7JSs7x6';
export const mint = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
export const price = '0.01';
export const piJourneyId = 'PI-072';
const base58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const pendingMessage = 'Awaiting a confirmed receipt. Check this same trip again.';

export class PaymentError extends Error {
  constructor(message, httpStatus = 503, uncertain = false) {
    super(message);
    this.httpStatus = httpStatus;
    this.uncertain = uncertain;
  }
}

export function piCarrierWallet() {
  const address = process.env.PI_CARRIER_WALLET;
  if (!validBase58(address, 32) || address === payer || address === carrier) {
    throw new PaymentError('The Pi carrier wallet is not configured.');
  }
  return address;
}

function payment(tripId) {
  if (tripId === piJourneyId) {
    return { tripId, price, currency: 'USDC', network: 'devnet', payer, recipient: piCarrierWallet(),
      memo: 'cold-relay-pi-20261205-' + tripId };
  }
  const trip = trips.find(trip => trip.id === tripId);
  if (!trip) throw new PaymentError('Unknown trip.', 404);
  if (trip.accessMode === 'included') {
    return { tripId, status: 'included', price: '0.00', currency: 'USDC', message: 'The carrier includes this signed history with freight.' };
  }
  return { tripId, price, currency: 'USDC', network: 'devnet', payer, recipient: carrier,
    memo: 'cold-relay-20261205-' + tripId };
}

async function request(path, options = {}) {
  const key = process.env.SDP_API_KEY;
  if (!key) throw new PaymentError('Devnet payments are awaiting server configuration.');
  let response;
  let body;
  try {
    response = await fetch(sdp + path, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json', ...options.headers },
    });
    body = await response.json();
  } catch {
    throw new PaymentError('The payment provider is unavailable. Check this same trip again.', 503, options.method === 'POST');
  }
  if (!response.ok) {
    const code = body?.error?.code;
    const label = typeof code === 'string' && /^[A-Z_0-9]{1,64}$/.test(code) ? ' (' + code + ')' : '';
    const uncertain = options.method === 'POST' && (response.status >= 500 || response.status === 409);
    throw new PaymentError('The devnet payment provider returned HTTP ' + response.status + label + '.', 503, uncertain);
  }
  return body;
}

async function sourceWallet(info) {
  const result = await request('/v1/wallets');
  if (!Array.isArray(result?.data?.wallets)) throw new PaymentError('Unrecognized wallet response.');
  if (info.tripId === piJourneyId) {
    const recipients = result.data.wallets.filter(w => w?.publicKey === info.recipient && w.status === 'active');
    if (recipients.length !== 1) throw new PaymentError('The Pi carrier must be an active wallet in the devnet project.');
  }
  const matches = result.data.wallets.filter(w => w?.publicKey === payer && w.walletId === providerWalletId);
  if (matches.length !== 1 || !/^cwlt_[A-Za-z0-9_-]+$/.test(matches[0].id)) {
    throw new PaymentError('The configured buyer wallet could not be identified.');
  }
  return matches[0];
}

function validBase58(value, length) {
  if (typeof value !== 'string' || value.length < length || value.length > Math.ceil(length * 1.37) || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(value)) return false;
  let n = 0n;
  for (const c of value) n = n * 58n + BigInt(base58.indexOf(c));
  const leadingZeros = value.match(/^1*/)[0].length;
  const bytes = n === 0n ? 0 : Math.ceil(n.toString(2).length / 8);
  return leadingZeros + bytes === length;
}

export const validSignature = signature => validBase58(signature, 64);

function receipt(info, wallet, row) {
  if (!row || row.custodyWalletId !== wallet.id || row.providerWalletId !== providerWalletId ||
      row.direction !== 'outbound' || row.source !== payer || row.destination !== info.recipient ||
      row.memo !== info.memo || ![mint, 'USDC'].includes(row.token) ||
      typeof row.amount !== 'string' || !/^0\.010{0,4}$/.test(row.amount)) {
    throw new PaymentError('The provider record does not match this trip payment.');
  }
  if (row.status === 'failed') return { ...info, status: 'failed', message: 'The original trip payment failed. Review it with the operator.' };
  if (!['processing','confirmed','finalized'].includes(row.status)) throw new PaymentError('Unrecognized receipt status.');
  if (row.signature != null && !validSignature(row.signature)) throw new PaymentError('Invalid devnet transaction signature.');
  const evidence = row.signature ? { signature: row.signature, explorerUrl: 'https://explorer.solana.com/tx/' + row.signature + '?cluster=devnet' } : {};
  if (row.status === 'processing' || !row.signature) return { ...info, ...evidence, status: 'pending', message: pendingMessage };
  return { ...info, ...evidence, status: 'confirmed', confirmation: row.status };
}

async function lookup(info, wallet) {
  const query = new URLSearchParams({ custodyWalletId: wallet.id, search: info.memo, direction: 'outbound', pageSize: '100' });
  const result = await request('/v1/payments/transfers?' + query);
  if (!Array.isArray(result?.data) || result.meta?.hasMore !== false ||
      result.data.some(row => typeof row?.id !== 'string' || typeof row.memo !== 'string')) {
    throw new PaymentError('The payment provider returned incomplete trip history.');
  }
  const matches = result.data.filter(row => row?.memo === info.memo);
  if (matches.length > 1) throw new PaymentError('Multiple records match this trip. Ask the operator to reconcile them.');
  if (!matches.length) return { ...info, status: 'locked', message: 'Purchase access to this trip with devnet USDC.' };
  return receipt(info, wallet, matches[0]);
}

export async function getReceipt(tripId) {
  const info = payment(tripId);
  if (info.status === 'included') return info;
  return lookup(info, await sourceWallet(info));
}

export async function purchase(tripId) {
  const info = payment(tripId);
  if (info.status === 'included') return info;
  const wallet = await sourceWallet(info);
  const existing = await lookup(info, wallet);
  if (existing.status !== 'locked') return { ...existing, reused: true };
  if (wallet.isRuntimeExecutionAllowed !== true) throw new PaymentError('The buyer wallet is unavailable for signing.');
  // All clients buying this trip use the same key, including after a timeout or cold start.
  const key = createHash('sha256').update(wallet.id + '/' + info.memo).digest('hex');
  let result;
  try {
    result = await request('/v1/payments/transfers/execute', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ sourceCustodyWalletId: wallet.id, destination: info.recipient, token: mint, amount: price, memo: info.memo }),
    });
  } catch (error) {
    if (error.uncertain) return { ...info, status: 'pending', message: pendingMessage };
    throw error;
  }
  return { ...receipt(info, wallet, result?.data?.transfer), reused: false };
}
