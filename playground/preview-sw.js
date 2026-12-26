// Routes <scope>/__preview__/<port>/* to the runtime in the host page. Same-origin: NOT isolated.
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  const u = new URL(e.request.url), m = u.pathname.match(/\/__preview__\/(\d+)(\/.*)?$/);
  if (!m) return;
  e.respondWith((async () => {
    const host = (await clients.matchAll({ type: 'window' })).find(c => !c.url.includes('/__preview__/'));
    if (!host) return new Response('host page closed', { status: 502 });
    const ch = new MessageChannel(), reply = new Promise(ok => { ch.port1.onmessage = ev => ok(ev.data); });
    host.postMessage({ port: +m[1], url: (m[2] || '/') + u.search, method: e.request.method }, [ch.port2]);
    const r = await reply;
    return new Response([204, 304].includes(r.status) ? null : r.body, { status: r.status, headers: { ...r.headers, 'cache-control': 'no-store, no-cache, must-revalidate', 'content-security-policy': "default-src 'self' 'unsafe-inline' data:; script-src 'self' 'unsafe-inline' 'unsafe-eval'" } });
  })());
});
