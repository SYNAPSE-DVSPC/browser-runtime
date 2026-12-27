const PREFIX = '/__browser_runtime_preview__/';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  const data = event.data;
  const source = event.source;
  const port = event.ports?.[0];
  if (data?.type !== 'browser-runtime-claim-clients' || !/^[a-f0-9-]{16,64}$/i.test(data.session || '') || !source || !port) return;
  let sourceUrl;
  try { sourceUrl = new URL(source.url); } catch { return; }
  if (sourceUrl.pathname !== '/__browser-runtime-setup.html' || sourceUrl.searchParams.get('session') !== data.session) return;
  event.waitUntil((async () => {
    try {
      await self.clients.claim();
      port.postMessage({ type: 'browser-runtime-clients-claimed', session: data.session, ok: true });
    } catch (error) {
      port.postMessage({ type: 'browser-runtime-clients-claimed', session: data.session, ok: false, message: error instanceof Error ? error.message : String(error) });
    } finally {
      port.close();
    }
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith(PREFIX)) return;
  event.respondWith((async () => {
    const parts = url.pathname.slice(PREFIX.length).split('/');
    const session = parts.shift() || '';
    const port = Number(parts.shift());
    const path = '/' + parts.join('/');
    if (!/^[a-f0-9-]{16,64}$/i.test(session) || !Number.isInteger(port) || port < 1 || port > 65535 || path.includes('/../') || path.endsWith('/..')) {
      return new Response('Invalid preview route', { status: 400 });
    }
    const setups = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const setup = setups.find(client => {
      const candidate = new URL(client.url);
      return candidate.pathname === '/__browser-runtime-setup.html' && candidate.searchParams.get('session') === session;
    });
    if (!setup) return new Response('Browser Runtime preview host is not connected. Reopen the preview.', { status: 503 });
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const channel = new MessageChannel();
    const response = new Promise(resolve => {
      const timer = setTimeout(() => resolve(null), 35_000);
      channel.port1.onmessage = message => { clearTimeout(timer); resolve(message.data); };
      channel.port1.onmessageerror = () => { clearTimeout(timer); resolve(null); };
      // Explicitly start the receiving port for engines that do not auto-start it
      // when an onmessage handler is assigned.
      channel.port1.start();
    });
    setup.postMessage({
      type: 'browser-runtime-proxy', session, requestId, port,
      path: path + url.search, method: event.request.method,
    }, [channel.port2]);
    const result = await response;
    if (!result || typeof result.status !== 'number' || typeof result.body !== 'string') {
      return new Response('Browser Runtime preview request timed out or lost its host connection.', { status: 504 });
    }
    const headers = new Headers(result.headers || {});
    headers.set('cache-control', 'no-store');
    // The IDE origin opts into COEP require-corp, while the preview host opts
    // into COEP credentialless. Service Worker responses bypass PreviewHandler,
    // so restore both headers needed to embed the proxied document.
    headers.set('cross-origin-embedder-policy', 'credentialless');
    headers.set('cross-origin-resource-policy', 'cross-origin');
    headers.set('content-security-policy', [
      "default-src 'self' data: blob:",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '));
    return new Response(['HEAD', '204', '304'].includes(event.request.method) ? null : result.body, {
      status: result.status, headers,
    });
  })());
});
