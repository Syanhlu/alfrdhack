import { getReceipt, PaymentError, purchase } from '../lib/payments.mjs';

function validOrigin(req) {
  if (!req.headers.origin) return true;
  const scheme = req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http');
  return req.headers.origin === scheme + '://' + req.headers.host;
}

export default async function access(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    let input;
    if (req.method === 'GET') {
      input = req.query;
    } else if (req.method === 'POST') {
      if (!validOrigin(req)) throw new PaymentError('Cross-origin purchases are disabled.', 403);
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        throw new PaymentError('Send a JSON purchase request.', 415);
      }
      if (Object.keys(req.query ?? {}).length) throw new PaymentError('Use a JSON body containing only tripId.', 400);
      try { input = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; }
      catch { throw new PaymentError('Invalid JSON purchase request.', 400); }
    } else {
      res.setHeader('Allow', 'GET, POST');
      throw new PaymentError('Use GET or POST for trip access.', 405);
    }
    if (!input || typeof input.tripId !== 'string' || Object.keys(input).length !== 1) {
      throw new PaymentError('Supply exactly one tripId.', 400);
    }
    const result = await (req.method === 'POST' ? purchase(input.tripId) : getReceipt(input.tripId));
    const status = result.status === 'pending' ? 202 : result.status === 'failed' ? 409 : 200;
    return res.status(status).json(result);
  } catch (error) {
    const known = error instanceof PaymentError;
    return res.status(known ? error.httpStatus : 503).json({
      status: 'unavailable', message: known ? error.message : 'Unable to verify the trip payment. Try again shortly.',
    });
  }
}
