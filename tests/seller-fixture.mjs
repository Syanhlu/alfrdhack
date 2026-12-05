import { sellerCookie } from '../lib/seller-session.mjs';

export function sellerHeaders(t) {
  for (const [name,value] of Object.entries({SELLER_PASSWORD:'demo-pass',SELLER_SESSION_KEY:'test-fixture-independent-signing-key'})) {
    const prior = process.env[name];
    process.env[name] = value;
    t.after(() => {if (prior === undefined) delete process.env[name]; else process.env[name]=prior;});
  }
  return {cookie:sellerCookie().split(';')[0]};
}
