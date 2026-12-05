export function piOrigin() {
  const url = new URL(process.env.STRAWBERRY_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('Invalid carrier endpoint.');
  return url.origin;
}

export async function fetchFleetMemos(method = 'GET') {
  const token = process.env.STRAWBERRY_TOKEN;
  if (!token || token.length < 32) throw Error('Missing carrier credentials.');
  const response = await fetch(piOrigin() + '/v1/fleet/memos', {
    method, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:method === 'POST' ? '{"action":"publish"}' : undefined, redirect:'error',signal:AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error('Carrier wallet history unavailable.');
  return response;
}
