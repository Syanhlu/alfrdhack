import { clearSellerCookie, isSeller, sellerCookie, validPassword } from '../lib/seller-session.mjs';

export default function session(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Vary','Cookie');
  if (req.method === 'GET') return res.status(200).json({authenticated:isSeller(req)});
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow','GET, POST, DELETE');
    return res.status(405).json({message:'Unsupported sign-in method.'});
  }
  const origin = req.headers?.origin;
  const protocol = req.headers?.['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http');
  if (origin && origin !== protocol+'://'+req.headers.host) return res.status(403).json({message:'Use the seller sign-in form.'});
  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie',clearSellerCookie());
    return res.status(200).json({authenticated:false});
  }
  if (req.headers?.['content-type']?.split(';')[0] !== 'application/json') return res.status(415).json({message:'Use the seller sign-in form.'});
  let body = req.body;
  try {if (typeof body === 'string') body = JSON.parse(body);} catch {body = null;}
  if (!validPassword(body?.password)) return res.status(401).json({message:'Seller access code was not accepted.'});
  res.setHeader('Set-Cookie',sellerCookie());
  return res.status(200).json({authenticated:true});
}
