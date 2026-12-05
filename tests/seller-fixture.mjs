import { sellerCookie } from '../lib/seller-session.mjs';

export function sellerHeaders(t) {
  const prior = process.env.SELLER_PASSWORD;
  process.env.SELLER_PASSWORD = 'example-operator-fixture-for-authenticated-tests';
  t.after(() => {if (prior === undefined) delete process.env.SELLER_PASSWORD; else process.env.SELLER_PASSWORD=prior;});
  return {cookie:sellerCookie().split(';')[0]};
}
