export function piOrigin() {
  const url = new URL(process.env.STRAWBERRY_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('Invalid carrier endpoint.');
  return url.origin;
}
