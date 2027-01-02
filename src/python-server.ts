import type { HttpResponse } from './index.js';
import { DevLog, previewHook } from './devtools.js';

export const pythonServers: Record<string, { packages: string[]; sample: string }> = {
  flask: { packages: ['flask'], sample: "from flask import Flask, request\napp = Flask(__name__)\n\n@app.get('/')\ndef home():\n    return '<h1>hello from flask</h1>'\n\n@app.post('/echo')\ndef echo():\n    return {'got': request.get_json()}\n" },
  django: { packages: ['django', 'tzdata', 'werkzeug'], sample: "import json, django\nfrom django.conf import settings\nfrom django.core.wsgi import get_wsgi_application\nfrom django.http import HttpResponse, JsonResponse\nfrom django.urls import path\nfrom django.views.decorators.csrf import csrf_exempt\n\nsettings.configure(DEBUG=True, SECRET_KEY='dev-only', ROOT_URLCONF=__name__, ALLOWED_HOSTS=['*'])\ndjango.setup()\n\ndef home(request):\n    return HttpResponse('<h1>hello from django</h1><a href=\"/about\">about</a>')\n\ndef about(request):\n    return HttpResponse('<p>about page</p><a href=\"/\">home</a>')\n\n@csrf_exempt\ndef echo(request):\n    return JsonResponse({'got': json.loads(request.body)})\n\nurlpatterns = [path('', home), path('about', about), path('echo', echo)]\napp = get_wsgi_application()\n" },
  fastapi: { packages: ['fastapi'], sample: "from fastapi import FastAPI\napp = FastAPI()\n\n@app.get('/')\ndef home():\n    return {'message': 'hello from fastapi'}\n\n@app.post('/echo')\ndef echo(item: dict):\n    return {'got': item}\n" },
};

// MarkupSafe publishes no browser wheel; its pure-Python fallback is in the source archive.
const SETUP = String.raw`
import io, os, tarfile, sysconfig, micropip
from pyodide.http import pyfetch
if {'flask', 'werkzeug'} & set(PACKAGES):
    d = await (await pyfetch('https://pypi.org/pypi/markupsafe/json')).json()
    url = next(u['url'] for u in d['urls'] if u['packagetype'] == 'sdist')
    site, version = sysconfig.get_paths()['purelib'], d['info']['version']
    os.makedirs(site + '/markupsafe', exist_ok=True)
    os.makedirs(f'{site}/markupsafe-{version}.dist-info', exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(await (await pyfetch(url)).bytes())) as t:
        for m in t.getmembers():
            if '/src/markupsafe/' in m.name and m.name.endswith('.py'):
                open(site + '/markupsafe/' + m.name.rsplit('/', 1)[1], 'wb').write(t.extractfile(m).read())
    open(f'{site}/markupsafe-{version}.dist-info/METADATA', 'w').write(f'Metadata-Version: 2.1\nName: MarkupSafe\nVersion: {version}\n')
await micropip.install(list(PACKAGES))
`;
const BRIDGE = String.raw`
import json, inspect, os
os.environ['DJANGO_ALLOW_ASYNC_UNSAFE'] = '1'  # one request at a time, no real threads
_client, _jar = None, {}
from urllib.parse import urlsplit
try:
    import anyio.to_thread
    async def _inline(func, *args, **kwargs): return func(*args)  # no threads in the browser
    anyio.to_thread.run_sync = _inline
except ImportError:
    pass
async def __handle(method, url, body, headers_json):
    global _client
    headers, u = {k.lower(): v for k, v in json.loads(headers_json).items()}, urlsplit(url)
    if _jar and 'cookie' not in headers: headers['cookie'] = '; '.join(f'{k}={v}' for k, v in _jar.items())
    if inspect.iscoroutinefunction(getattr(app, '__call__', None)):
        scope = {'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1', 'method': method, 'scheme': 'http', 'path': u.path, 'raw_path': u.path.encode(), 'query_string': u.query.encode(), 'headers': [(k.lower().encode(), v.encode()) for k, v in headers.items()], 'client': ('127.0.0.1', 0), 'server': ('localhost', 8000), 'root_path': ''}
        out = {'status': 500, 'headers': {}, 'body': b''}
        async def receive(): return {'type': 'http.request', 'body': body.encode(), 'more_body': False}
        async def send(m):
            if m['type'] == 'http.response.start':
                pairs = [(k.decode().lower(), v.decode()) for k, v in m['headers']]
                for k, v in pairs:
                    if k == 'set-cookie':
                        name, _, value = v.split(';')[0].partition('=')
                        _jar[name] = value
                visible = {k: v for k, v in pairs if k != 'set-cookie'}
                cookies = [v for k, v in pairs if k == 'set-cookie']
                if cookies: visible['set-cookie'] = '\n'.join(cookies)
                out.update(status=m['status'], headers=visible)
            else: out['body'] += m.get('body', b'')
        await app(scope, receive, send)
    else:
        from werkzeug.test import Client
        _client = _client or Client(app)  # keeps cookies between requests
        r = _client.open(url, method=method, data=body, headers=headers)
        out = {'status': r.status_code, 'headers': {k.lower(): v for k, v in r.headers.items()}, 'body': r.data}
    out['body'] = out['body'].decode('utf-8', 'replace')
    return json.dumps(out)
`;

/** Runs a Flask or FastAPI `app` in a worker. Requests call it directly (WSGI/ASGI); there are no sockets. */
export class PythonServer {
  private pending = new Map<number, { ok(v: any): void; no(e: Error): void }>();
  private id = 0;
  private disposed = false;
  private serial: Promise<void> = Promise.resolve();
  private constructor(private worker: Worker, private workerUrl: string) {}

  static async start(code: string, { packages, modules = '/node_modules/', log = (_: string) => {}, maxOutputChars = 1_000_000, startupTimeoutMs = 300_000, signal }: { packages: string[]; modules?: string; log?: (text: string) => void; maxOutputChars?: number; startupTimeoutMs?: number; signal?: AbortSignal }) {
    if (signal?.aborted) throw new Error('PythonServer startup aborted');
    if (!Array.isArray(packages) || packages.some(name => typeof name !== 'string' || !name.trim())) throw new TypeError('packages must be an array of non-empty package names');
    if (!Number.isSafeInteger(maxOutputChars) || maxOutputChars <= 0) throw new RangeError('maxOutputChars must be a positive integer');
    if (!Number.isSafeInteger(startupTimeoutMs) || startupTimeoutMs < 1_000 || startupTimeoutMs > 900_000) throw new RangeError('startupTimeoutMs must be an integer between 1000 and 900000');
    const source = `const base = ${JSON.stringify(new URL(modules, location.href).href)}; let py, outputChars = 0, outputLimited = false;
      const progress = stage => postMessage({ progress: String(stage) });
      const log = s => { const text = String(s); outputChars += text.length; if (outputChars > ${maxOutputChars}) { if (!outputLimited) { outputLimited = true; postMessage({ limit: true }); } return; } postMessage({ log: text + '\\n' }); };
      async function start(code, packages) {
        progress('Loading the Pyodide module');
        const { loadPyodide } = await import(base + 'pyodide/pyodide.mjs');
        progress('Loading the Pyodide runtime and lock file');
        const lockResponse = await fetch(base + 'pyodide/pyodide-lock.json', { signal: AbortSignal.timeout(30_000) });
        if (!lockResponse.ok) throw new Error('Pyodide lock file request failed (' + lockResponse.status + ')');
        const lock = await lockResponse.json(); lock.packages = {}; // resolve from PyPI
        const lockUrl = URL.createObjectURL(new Blob([JSON.stringify(lock)]));
        try { py = await loadPyodide({ indexURL: base + 'pyodide/', lockFileURL: lockUrl }); }
        finally { URL.revokeObjectURL(lockUrl); }
        py.setStdout({ batched: log }); py.setStderr({ batched: log });
        const wheel = async n => {
          const response = await fetch('https://pypi.org/pypi/' + n + '/json', { signal: AbortSignal.timeout(30_000) });
          if (!response.ok) throw new Error('PyPI metadata request for ' + n + ' failed (' + response.status + ')');
          const metadata = await response.json();
          const file = metadata.urls.find(u => u.filename.endsWith('none-any.whl'));
          if (!file) throw new Error('PyPI did not publish a pure-Python wheel for ' + n);
          return file.url;
        };
        progress('Resolving base Python tooling from PyPI');
        const baseWheels = await Promise.all([wheel('packaging'), wheel('micropip')]);
        progress('Installing base Python tooling');
        await py.loadPackage(baseWheels);
        py.globals.set('PACKAGES', py.toPy(packages));
        const steps = [${JSON.stringify(SETUP)}, code, ${JSON.stringify(BRIDGE)}];
        const labels = ['Installing requested Python packages', 'Executing the Python application', 'Installing the Python request bridge'];
        for (let i = 0; i < steps.length; i++) { progress(labels[i]); await py.runPythonAsync(steps[i]); }
        progress('Python application ready');
      }
      onmessage = async ({ data: d }) => {
        try {
          if (d.code !== undefined) { await start(d.code, d.packages); postMessage({ id: d.id }); }
          else postMessage({ id: d.id, res: JSON.parse(await py.globals.get('__handle')(d.method, d.path, d.body, JSON.stringify(d.headers))) });
        } catch (e) { postMessage({ id: d.id, error: String(e.message ?? e) }); }
      };`;
    const workerUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    let worker: Worker;
    try { worker = new Worker(workerUrl, { type: 'module' }); }
    catch (error) { URL.revokeObjectURL(workerUrl); throw error; }
    const server = new PythonServer(worker, workerUrl);
    const onAbort = () => server.dispose(new Error('PythonServer startup aborted'));
    let startupStage = 'Creating the Python worker';
    signal?.addEventListener('abort', onAbort, { once: true });
    server.worker.onmessage = ({ data }) => {
      if (data.progress !== undefined) {
        startupStage = String(data.progress);
        try { log('[PythonServer] ' + startupStage + '\n'); } catch { /* progress reporting is observational */ }
        return;
      }
      if (data.limit) { server.dispose(new Error('PythonServer output limit exceeded')); return; }
      if (data.log !== undefined) { try { log(data.log); } catch { /* logging is observational */ } return; }
      const p = server.pending.get(data.id);
      if (data.error) p?.no(new Error(data.id === 1 ? `${data.error} (startup stage: ${startupStage})` : data.error)); else p?.ok(data.res);
    };
    server.worker.onerror = e => server.dispose(new Error(`${e.message || 'Python worker failed'} (last startup stage: ${startupStage})`));
    try {
      if (signal?.aborted) throw new Error('PythonServer startup aborted');
      try { await server.call({ code, packages }, startupTimeoutMs); }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes('request timed out')) throw new Error(`${message} (last startup stage: ${startupStage})`);
        throw error;
      }
      if (signal?.aborted) throw new Error('PythonServer startup aborted');
      return server;
    } catch (error) { server.dispose(error instanceof Error ? error : new Error(String(error))); throw error; }
    finally { signal?.removeEventListener('abort', onAbort); }
  }
  private call(message: object, timeoutMs: number): Promise<any> {
    if (this.disposed) return Promise.reject(new Error('PythonServer disposed'));
    const id = ++this.id;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => this.dispose(new Error(`PythonServer request timed out after ${timeoutMs} ms`)), timeoutMs);
      const end = () => { clearTimeout(timer); this.pending.delete(id); };
      this.pending.set(id, { ok: v => { end(); ok(v); }, no: e => { end(); no(e); } });
      try { this.worker.postMessage({ ...message, id }); }
      catch (error) { end(); no(error instanceof Error ? error : new Error(String(error))); }
    });
  }
  request(path = '/', { method = 'GET', body = '', headers = {} as Record<string, string> } = {}): Promise<HttpResponse> {
    // Pyodide apps are single-worker interpreters; serialize requests to prevent interleaved scopes.
    const task = this.serial.then(() => this.call({ method, path, body, headers }, 30_000));
    this.serial = task.then(() => undefined, () => undefined);
    return task;
  }
  dispose(reason = new Error('server disposed')) {
    if (this.disposed) return;
    this.disposed = true; this.worker.onmessage = null; this.worker.onerror = null; this.worker.terminate(); URL.revokeObjectURL(this.workerUrl);
    for (const pending of this.pending.values()) pending.no(reason);
    this.pending.clear();
  }
}

// Links and forms are reported to the host, since a srcdoc frame has no server to navigate to.
const NAV = `<script>(() => {
  const go = m => parent.postMessage({ pyNav: m }, '*');
  addEventListener('click', e => { const a = e.target.closest?.('a[href]'); if (a && !a.getAttribute('href').startsWith('#')) { e.preventDefault(); go({ url: a.getAttribute('href') }); } });
  addEventListener('submit', e => { e.preventDefault(); const f = e.target; go({ url: f.getAttribute('action') || '', method: (f.getAttribute('method') || 'GET').toUpperCase(), body: new URLSearchParams(new FormData(f, e.submitter)).toString() }); });
})();</script>`;

/** Browsable view of a PythonServer in an isolated (opaque-origin) frame. */
export function previewPython(host: HTMLElement, server: PythonServer, log?: DevLog) {
  host.innerHTML = '<div class="mb-bar"><button data-a="back" title="Back">←</button><button data-a="reload" title="Reload">↻</button><input aria-label="Address" spellcheck="false"></div><iframe title="Preview" sandbox="allow-scripts allow-forms"></iframe>';
  const frame = host.querySelector('iframe')!, bar = host.querySelector('input')!, history: string[] = [];
  let current = '/';
  const load = async (url: string, method = 'GET', body = '') => {
    let target = new URL(url || current, 'http://app' + current);
    for (let hop = 0; hop < 6; hop++) {
      if (target.host !== 'app') return log?.add('network', 'warn', 'outside link not opened: ' + target.href);
      const path = target.pathname + (method === 'GET' && body ? '?' + body : target.search);
      const r = await server.request(path, method === 'GET' ? {} : { method, body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      log?.add('network', r.status >= 400 ? 'error' : 'log', `${method} ${r.status} ${path}`);
      const next = r.headers['location'];
      if (next && r.status >= 300 && r.status < 400) {
        target = new URL(next, target);
        if (r.status < 307) { method = 'GET'; body = ''; }
        continue;
      }
      current = bar.value = path;
      let html = r.headers['content-type']?.includes('html') ? r.body : `<pre>${r.body.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`;
      for (const [tag, href] of html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/g)) {
        const css = await server.request(new URL(href!, target).pathname);
        if (css.status === 200) html = html.replace(tag, () => `<style>${css.body}</style>`);
      }
      frame.srcdoc = '<!doctype html>' + NAV + previewHook + html;
      return;
    }
  };
  const go = (url: string, method?: string, body?: string) => load(url, method, body).catch(e => log?.add('network', 'error', String(e.message ?? e)));
  const navigate = (url: string, method?: string, body?: string) => { history.push(current); return go(url, method, body); };
  const onMessage = (e: MessageEvent) => { const n = e.data?.pyNav; if (n && e.source === frame.contentWindow) navigate(n.url, n.method, n.body); };
  addEventListener('message', onMessage);
  bar.onkeydown = e => { if (e.key === 'Enter') navigate(bar.value); };
  host.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { const p = history.pop(); if (p !== undefined) go(p); };
  host.querySelector<HTMLElement>('[data-a=reload]')!.onclick = () => go(current);
  go('/');
  return { navigate, destroy() { removeEventListener('message', onMessage); host.innerHTML = ''; } };
}