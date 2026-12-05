import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const name = '__Host-cold-relay-seller';
const lifetime = 8 * 60 * 60;
const attributes = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const configured = () => Boolean(process.env.SELLER_PASSWORD) && (process.env.SELLER_SESSION_KEY?.length ?? 0) >= 32;
const equal = (left,right) => timingSafeEqual(createHash('sha256').update(left).digest(), createHash('sha256').update(right).digest());
const signature = expiry => createHmac('sha256', process.env.SELLER_SESSION_KEY)
  .update('seller-session-v2.' + expiry + '.' + process.env.SELLER_PASSWORD).digest('base64url');
export const validPassword = password => configured() && typeof password === 'string' && password.length <= 512 && equal(password,process.env.SELLER_PASSWORD);

export function sellerCookie(now = Date.now()) {
  if (!configured()) throw Error('Seller sign-in unavailable');
  const expiry = Math.floor(now/1000) + lifetime;
  return name + '=' + expiry + '.' + signature(expiry) + '; Max-Age=' + lifetime + '; ' + attributes;
}
export const clearSellerCookie = () => name + '=; Max-Age=0; ' + attributes;

export function isSeller(req,now = Date.now()) {
  if (!configured()) return false;
  const cookie = (req.headers?.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='));
  if (!cookie) return false;
  const match = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(cookie.slice(name.length+1));
  const current = Math.floor(now/1000);
  return Boolean(match && Number(match[1]) > current && Number(match[1]) <= current + lifetime && equal(match[2],signature(match[1])));
}

export function requireSeller(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Vary','Cookie');
  if (isSeller(req)) return true;
  res.status(401).json({message:'Sign in to the seller console.'});
  return false;
}
