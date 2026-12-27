// A real Chromium on a server, driven by remoteBrowser() over an authenticated WebSocket.
import { WebSocketServer } from 'ws';
import { chromium } from 'playwright';
import { createHash, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { access, chmod, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const constantTimeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
};
function privateIp(address) {
  const value = String(address).toLowerCase().split('%')[0];
  if (isIP(value) === 4) {
    const n = value.split('.').map(Number), [a, b] = n;
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) ||
      (a === 255 && b === 255);
  }
  if (isIP(value) === 6) {
    // Conservatively reject mapped IPv4, unspecified, loopback, unique-local,
    // link-local, multicast and documentation-only prefixes.
    return value === '::' || value === '::1' || value.startsWith('::ffff:') ||
      /^(fc|fd)/.test(value) || /^fe[89ab]/.test(value) || /^ff/.test(value) ||
      value.startsWith('2001:db8:');
  }
  return true;
}
async function privateHost(host) {
  const normalized = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(normalized)) return privateIp(normalized);
  try {
    const addresses = await lookup(normalized, { all: true, verbatim: true });
    return addresses.length === 0 || addresses.some(({ address }) => privateIp(address));
  } catch { return true; }
}

/**
 * Local development defaults to a generated single-user token and loopback bind.
 * Hosted deployments MUST set production=true, provide per-session authenticate(),
 * and route all browser traffic through an enforcing egress proxy.
 */
export async function startBrowserServer({
  port = 8090,
  host = '127.0.0.1',
  token = randomBytes(32).toString('hex'),
  origins,
  authenticate,
  production = false,
  egressProxy,
  allowPrivate = false,
  stateDir,
  stateFile,
  maxSessions = 4,
  maxConnections = 16,
  authTimeoutMs = 5000,
  maxPendingCommands = 32,
  maxPagesPerSession = 10,
  maxAuthFailuresPerAddress = 10,
  authFailureWindowMs = 60_000,
} = {}) {
  if (production) {
    if (typeof authenticate !== 'function') throw new Error('production mode requires an asynchronous per-session authenticate(token, request) function');
    if (!egressProxy?.server) throw new Error('production mode requires an egressProxy that enforces private-network and metadata-address denial');
    if (!Array.isArray(origins) || origins.length === 0) throw new Error('production mode requires an explicit origin allowlist');
    if (origins.some(origin => typeof origin !== 'string' || !/^https?:\/\//i.test(origin) || new URL(origin).origin !== origin)) throw new Error('production origins must be exact HTTP(S) origins, not paths or wildcards');
    if (egressProxy.bypass) throw new Error('production egressProxy cannot configure bypass hosts');
    if (allowPrivate) throw new Error('production mode cannot enable allowPrivate');
    if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('production mode must bind to loopback behind a TLS-terminating reverse proxy');
  }
  if (origins === undefined) origins = ['http://localhost:8080'];
  if (!Array.isArray(origins) || origins.some(origin => typeof origin !== 'string')) throw new TypeError('origins must be an array of origin strings');
  if (stateFile) throw new Error('shared stateFile is no longer supported; use stateDir for per-session state');
  for (const [name, value] of Object.entries({ maxSessions, maxConnections, authTimeoutMs, maxPendingCommands, maxPagesPerSession, maxAuthFailuresPerAddress, authFailureWindowMs })) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive integer`);
  }
  const browser = await chromium.launch({ proxy: egressProxy });
  let wss;
  try {
    wss = new WebSocketServer({
      host, port, maxPayload: 20e6,
      verifyClient: ({ origin }) => !origin || origins.includes(origin),
    });
    await new Promise((ok, no) => { wss.once('listening', ok); wss.once('error', no); });
  } catch (error) {
    try { wss?.close(); } catch { /* startup cleanup */ }
    await browser.close();
    throw error;
  }
  let sessions = 0, connections = 0;
  const activeSessionKeys = new Set(), authFailures = new Map();
  const rateLimited = address => {
    const item = authFailures.get(address);
    if (!item) return false;
    if (item.resetAt <= Date.now()) { authFailures.delete(address); return false; }
    return item.count >= maxAuthFailuresPerAddress;
  };
  const recordAuthFailure = address => {
    const now = Date.now(), item = authFailures.get(address);
    if (!item || item.resetAt <= now) authFailures.set(address, { count: 1, resetAt: now + authFailureWindowMs });
    else item.count++;
    if (authFailures.size > 10_000) for (const [key, bucket] of authFailures) if (bucket.resetAt <= now) authFailures.delete(key);
  };
  wss.on('connection', (ws, request) => {
    connections++;
    if (connections > maxConnections) { connections--; ws.close(4003, 'too many connections'); return; }
    const address = request.socket.remoteAddress ?? 'unknown';
    if (rateLimited(address)) { connections--; ws.close(4005, 'authentication rate limit exceeded'); return; }
    let authenticated = false, authTimer;
    const authController = new AbortController();
    const closeConnection = () => {
      connections = Math.max(0, connections - 1);
      if (authTimer) clearTimeout(authTimer);
      if (!authenticated) authController.abort();
    };
    ws.once('close', closeConnection);
    authTimer = setTimeout(() => { if (!authenticated) { authController.abort(); recordAuthFailure(address); ws.close(4001, 'authentication timeout'); } }, authTimeoutMs);
    const onAuth = async raw => {
      ws.off('message', onAuth);
      let message; try { message = JSON.parse(raw.toString()); } catch { recordAuthFailure(address); ws.close(4001, 'invalid authentication message'); return; }
      if (typeof message?.token !== 'string' || message.token.length === 0 || message.token.length > 8192) {
        recordAuthFailure(address); ws.close(4001, 'invalid authentication credential'); return;
      }
      let identity;
      try {
        if (authenticate) {
          let abortAuth;
          const aborted = new Promise((_, reject) => {
            abortAuth = () => reject(new Error('authentication aborted'));
            if (authController.signal.aborted) abortAuth();
            else authController.signal.addEventListener('abort', abortAuth, { once: true });
          });
          try {
            identity = await Promise.race([
              Promise.resolve().then(() => authenticate(message.token, { origin: request.headers.origin, remoteAddress: request.socket.remoteAddress, signal: authController.signal })),
              aborted,
            ]);
          } finally { if (abortAuth) authController.signal.removeEventListener('abort', abortAuth); }
        } else if (constantTimeEqual(message.token, token)) identity = { userId: 'local', workspaceId: 'local', sessionId: randomUUID() };
      } catch { identity = null; }
      if (ws.readyState !== 1) return;
      if (!identity || typeof identity !== 'object' ||
          !['userId', 'workspaceId', 'sessionId'].every(k => typeof identity[k] === 'string' && identity[k].length > 0 && identity[k].length <= 256)) {
        recordAuthFailure(address); ws.close(4001, 'authentication failed'); return;
      }
      authFailures.delete(address);
      if (sessions >= maxSessions) { ws.close(4002, 'too many sessions'); return; }
      const sessionKey = `${identity.userId}\0${identity.workspaceId}\0${identity.sessionId}`;
      if (activeSessionKeys.has(sessionKey)) { ws.close(4004, 'browser session is already connected'); return; }
      activeSessionKeys.add(sessionKey);
      authenticated = true; clearTimeout(authTimer); sessions++;
      ws.once('close', () => { sessions = Math.max(0, sessions - 1); });
      try {
        ws.send(JSON.stringify({ type: 'authenticated' }));
        void session(ws, browser, { allowPrivate, stateDir, identity, maxPendingCommands, maxPagesPerSession })
          .catch(() => { if (ws.readyState === 1) ws.close(1011, 'browser session failed'); })
          .finally(() => activeSessionKeys.delete(sessionKey));
      } catch {
        activeSessionKeys.delete(sessionKey);
        ws.close(1011, 'failed to create browser session');
      }
    };
    ws.on('message', onAuth);
  });
  return {
    token: authenticate ? undefined : token,
    port: wss.address().port,
    async close() {
      for (const client of wss.clients) client.close(1001, 'server shutting down');
      await new Promise(resolve => wss.close(resolve));
      await browser.close();
    },
  };
}

/** One browser context per authenticated identity/session; no cross-session storage file. */
function session(ws, browser, { allowPrivate, stateDir, identity, maxPendingCommands, maxPagesPerSession }) {
  const send = m => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const quiet = p => p?.catch(() => {});
  const pages = new Map(), dialogs = [];
  let sessionStatePath;
  let context, active, cdp, chooser, closed = false, nextId = 0, size = { width: 800, height: 600 }, pendingCommands = 0;
  const createPage = async () => { if (pages.size >= maxPagesPerSession) throw new Error('browser tab limit reached'); return context.newPage(); };
  const title = p => Promise.race([p.title().catch(() => ''), new Promise(ok => setTimeout(ok, 500, ''))]);
  let shown = '';
  const tabs = async () => {
    const list = await Promise.all([...pages].map(async ([id, p]) => ({ id, url: p.url(), title: await title(p), active: p === active })));
    if (JSON.stringify(list) !== shown) { shown = JSON.stringify(list); send({ type: 'tabs', tabs: list }); }
  };
  const poll = setInterval(() => quiet(tabs()), 700);
  const show = async page => {
    if (!page || page.isClosed()) return;
    await quiet(cdp?.detach());
    active = page; await page.bringToFront(); await page.setViewportSize(size);
    const s = cdp = await context.newCDPSession(page);
    s.on('Page.screencastFrame', ({ data, sessionId }) => { send({ type: 'frame', data }); quiet(s.send('Page.screencastFrameAck', { sessionId })); });
    await s.send('Page.startScreencast', { format: 'jpeg', quality: 70 });
    await tabs();
  };
  const logs = [];
  const record = (source, level, text) => {
    const entry = { at: Date.now(), source, level, text: String(text).slice(0, 4000) };
    logs.push(entry); if (logs.length > 1000) logs.shift(); send({ type: 'log', entry });
  };
  const devtools = {
    logs: a => logs.filter(e => (!a.level || e.level === a.level) && (!a.source || e.source === a.source)).slice(-Math.max(1, Math.min(500, Number(a.limit ?? 100)))),
    evaluate: a => active.evaluate(a.expression),
    snapshot: async () => ({ url: active.url(), title: await title(active), tree: await active.locator('body').ariaSnapshot() }),
    screenshot: async () => ({ jpeg: (await active.screenshot({ type: 'jpeg', quality: 60 })).toString('base64') }),
    navigate: async a => { await handle({ type: 'navigate', url: a.url }); return active.url(); },
    click: a => active.click(a.selector, { timeout: 5000 }).then(() => 'ok'),
    fill: a => active.fill(a.selector, a.value, { timeout: 5000 }).then(() => 'ok'),
    dialog: a => handle({ type: 'dialog', ...a }),
  };
  const attach = page => {
    page.on('console', m => record('console', m.type() === 'error' ? 'error' : m.type() === 'warning' ? 'warn' : 'log', m.text()));
    page.on('pageerror', e => record('page', 'error', e.stack || e.message));
    page.on('response', r => record('network', r.status() >= 400 ? 'error' : 'log', `${r.request().method()} ${r.status()} ${r.url()}`));
    page.on('requestfailed', r => record('network', 'error', `${r.method()} FAILED ${r.url()} ${r.failure()?.errorText}`));
    pages.set(++nextId, page);
    if (!active) active = page;
    page.on('framenavigated', f => f === page.mainFrame() && quiet(tabs()));
    page.on('load', () => quiet(tabs()));
    page.on('close', () => {
      for (const [id, p] of pages) if (p === page) pages.delete(id);
      if (closed) return;
      if (page !== active) return quiet(tabs());
      const last = [...pages.values()].at(-1); quiet(last ? show(last) : createPage());
    });
    page.on('dialog', d => { dialogs.push(d); send({ type: 'dialog', kind: d.type(), message: d.message(), value: d.defaultValue() }); });
    page.on('filechooser', c => { chooser = c; send({ type: 'filechooser', multiple: c.isMultiple() }); });
    page.on('download', async d => {
      const data = await d.path().then(readFile).catch(() => null);
      if (data && data.length < 15e6) send({ type: 'download', name: d.suggestedFilename(), data: data.toString('base64') });
      else send({ type: 'error', message: 'download failed or too large' });
    });
    quiet(show(page));
  };
  const handle = async m => {
    const p = active;
    if (!p && !['newtab'].includes(m.type)) throw new Error('no active browser page');
    switch (m.type) {
      case 'devtools': {
        if (!Number.isSafeInteger(m.id) || typeof m.cmd !== 'string' || !m.args || typeof m.args !== 'object' || Array.isArray(m.args)) throw new Error('invalid devtools command');
        if (pendingCommands >= maxPendingCommands) return send({ type: 'result', id: m.id, error: 'too many pending commands' });
        pendingCommands++;
        try {
          if (!Object.hasOwn(devtools, m.cmd)) throw new Error('unknown command: ' + m.cmd);
          return send({ type: 'result', id: m.id, value: await devtools[m.cmd](m.args ?? {}) });
        } catch (e) { return send({ type: 'result', id: m.id, error: String(e.message).split('\n')[0] }); }
        finally { pendingCommands--; }
      }
      case 'navigate': {
        if (typeof m.url !== 'string' || m.url.length > 8192) throw new Error('invalid URL');
        const target = /^https?:\/\//i.test(m.url) ? m.url : 'https://' + m.url;
        const u = new URL(target); if (!['http:', 'https:'].includes(u.protocol)) throw new Error('only HTTP and HTTPS URLs are supported');
        return p.goto(u.href);
      }
      case 'back': return p.goBack();
      case 'forward': return p.goForward();
      case 'reload': return p.reload();
      case 'newtab': return createPage();
      case 'tab': return show(pages.get(m.id));
      case 'closetab': return pages.get(m.id)?.close();
      case 'resize': size = { width: Math.max(320, Math.min(Number(m.width) || 800, 2000)), height: Math.max(240, Math.min(Number(m.height) || 600, 2000)) }; return p.setViewportSize(size);
      case 'mouse': {
        if (!['move', 'down', 'up'].includes(m.action)) throw new Error('invalid mouse action');
        await p.mouse.move(Number(m.x), Number(m.y));
        return m.action === 'move' ? null : p.mouse[m.action]({ button: ['left', 'middle', 'right'].includes(m.button) ? m.button : 'left' });
      }
      case 'wheel': return p.mouse.wheel(Number(m.dx), Number(m.dy));
      case 'key': return !m.mods && m.key.length === 1 && m.key.charCodeAt(0) > 126 ? p.keyboard.insertText(m.key) : p.keyboard.press(m.mods + m.key);
      case 'paste': return p.keyboard.insertText(String(m.text ?? ''));
      case 'dialog': { const d = dialogs.shift(); return m.accept ? d?.accept(m.value) : d?.dismiss(); }
      case 'files': {
        if (!Array.isArray(m.files) || m.files.length > 20) throw new Error('invalid file selection');
        const files = m.files.map(f => {
          if (!f || typeof f.name !== 'string' || typeof f.data !== 'string' || f.data.length > 20_000_000) throw new Error('invalid upload');
          return { name: f.name.split(/[\\/]/).pop() || 'upload', mimeType: typeof f.type === 'string' ? f.type.slice(0, 200) : 'application/octet-stream', buffer: Buffer.from(f.data, 'base64') };
        });
        if (files.reduce((n, f) => n + f.buffer.length, 0) > 15_000_000) throw new Error('upload size limit exceeded');
        return chooser?.setFiles(files);
      }
      default: throw new Error(`unsupported browser message: ${m.type}`);
    }
  };
  const ready = (async () => {
    let storageState;
    if (stateDir) {
      const key = createHash('sha256').update(`${identity.userId}\0${identity.workspaceId}\0${identity.sessionId}`).digest('hex');
      const file = join(stateDir, `${key}.json`);
      await mkdir(stateDir, { recursive: true, mode: 0o700 });
      await chmod(stateDir, 0o700).catch(() => {});
      try { await access(file); await chmod(file, 0o600).catch(() => {}); storageState = file; } catch { /* a new session starts without saved state */ }
      sessionStatePath = file;
    }
    context = await browser.newContext({ viewport: size, acceptDownloads: true, serviceWorkers: 'block', ...(storageState ? { storageState } : {}) });
    if (!allowPrivate) await context.route('**/*', async route => {
      try {
        const url = new URL(route.request().url());
        if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
        if (await privateHost(url.hostname)) return route.abort('blockedbyclient');
        return route.continue();
      } catch { return route.abort('blockedbyclient'); }
    });
    context.on('page', attach);
    await createPage();
  })();
  ready.catch(e => ws.close(1011, String(e).slice(0, 100)));
  ws.on('message', async raw => {
    try { await ready; const message = JSON.parse(raw.toString()); await handle(message); }
    catch (e) { send({ type: 'error', message: String(e.message).split('\n')[0] }); }
  });
  return new Promise(resolve => ws.once('close', async () => {
    closed = true; clearInterval(poll); await quiet(ready);
    if (stateDir && context && sessionStatePath) {
      await quiet(context.storageState({ path: sessionStatePath }));
      await chmod(sessionStatePath, 0o600).catch(() => {});
    }
    await quiet(context?.close());
    resolve();
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const e = process.env;
  try {
    const s = await startBrowserServer({ port: Number(e.BROWSER_PORT || 8090), host: e.BROWSER_HOST || '127.0.0.1', token: e.BROWSER_TOKEN, origins: e.BROWSER_ORIGINS?.split(','), allowPrivate: e.BROWSER_ALLOW_PRIVATE === '1', production: e.BROWSER_PRODUCTION === '1' });
    // The same-origin IDE fetches the ephemeral token; never print it to logs.
    console.log(`Remote Browser service listening on 127.0.0.1:${s.port} (session token delivered by the IDE)`);
  } catch (error) {
    console.error(`[Remote Browser] ${error instanceof Error ? error.message : String(error)}`);
    if (/executable.*does not exist|browser.*not found/i.test(String(error))) console.error('Install the Chromium browser once with: npm run setup:browser');
    process.exitCode = 1;
  }
}
