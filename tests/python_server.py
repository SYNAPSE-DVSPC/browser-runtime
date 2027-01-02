# Flask and FastAPI through the SDK and IDE, plus the IDE's Web button. Needs setup-vivari.sh and network access to PyPI.
import json, os, queue, socket, subprocess, sys, threading
sys.path.insert(0, 'ide'); from serve import server
from playwright.sync_api import sync_playwright
from urllib.request import Request, urlopen
s = server(0); threading.Thread(target=s.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{s.server_port}'
LOGIN = """from flask import Flask, request, session, redirect
app = Flask(__name__); app.secret_key = 'k'
@app.get('/')
def home():
    u = session.get('u')
    return f'<p>hi {u}</p><a href="/out">sign out</a>' if u else '<form method="post" action="/login"><input name="u"><button>Sign in</button></form>'
@app.post('/login')
def login():
    session['u'] = request.form['u']; return redirect('/')
@app.get('/out')
def out():
    session.clear(); return redirect('/')
"""
JS = """async () => {
  const { PythonServer, pythonServers } = await import('/dist/browser.js'), out = {};
  window.__pythonServerTrace = [];
  const trace = (name, line) => { const entry = name + ': ' + line.trim(); window.__pythonServerTrace.push(entry); console.log(entry); };
  for (const [n, p] of Object.entries(pythonServers)) {
    const srv = await PythonServer.start(p.sample, { ...p, log: line => trace(n, line) });
    const home = await srv.request('/'), echo = await srv.request('/echo', { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json' } });
    out[n] = home.status === 200 && home.body.includes('hello from ' + n) && JSON.parse(echo.body).got.a === 1 && (await srv.request('/missing')).status === 404 || [home, echo];
    srv.dispose();
  }
  const cookieApp = `from fastapi import FastAPI, Request, Response
app = FastAPI()
@app.get('/set')
def set_cookie(response: Response):
    response.set_cookie('sid', 'cookie-ok')
    return {'ok': True}
@app.get('/read')
def read_cookie(request: Request):
    return {'sid': request.cookies.get('sid')}
`;
  const asgi = await PythonServer.start(cookieApp, { packages: ['fastapi'], log: line => trace('asgiCookies', line) });
  await asgi.request('/set');
  out.asgiCookies = JSON.parse((await asgi.request('/read')).body).sid === 'cookie-ok';
  asgi.dispose();
  return out;
}"""
# Use a dedicated free port so a stale local Browser service cannot silently
# make this integration test connect to the wrong process.
with socket.socket() as port_socket:
    port_socket.bind(('127.0.0.1', 0))
    browser_port = port_socket.getsockname()[1]
# The IDE reads both settings from its own process environment; configuring
# the child Browser service alone leaves /api/browser/config returning 503.
os.environ['BROWSER_PORT'] = str(browser_port)
os.environ['BROWSER_TOKEN'] = 't'
browser_server = subprocess.Popen(
    ['node', 'server/browser-server.mjs'], stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT, text=True,
    env={**os.environ, 'BROWSER_TOKEN': 't', 'BROWSER_ORIGINS': base, 'BROWSER_PORT': str(browser_port), 'BROWSER_ALLOW_PRIVATE': '1'},
)
startup_line = queue.Queue()
threading.Thread(target=lambda: startup_line.put(browser_server.stdout.readline()), daemon=True).start()
try:
    browser_startup = startup_line.get(timeout=45).strip()
except queue.Empty as exc:
    browser_server.kill()
    s.shutdown()
    raise RuntimeError('Remote Browser service did not report readiness within 45 seconds') from exc
if not browser_startup.startswith('Remote Browser service listening on '):
    exit_code = browser_server.poll()
    browser_server.kill()
    s.shutdown()
    raise RuntimeError(f'Remote Browser service failed to start (exit {exit_code}): {browser_startup or "no startup output"}')
print('Remote Browser service startup PASS', flush=True)
browser_output = []
def collect_browser_output():
    for line in iter(browser_server.stdout.readline, ''):
        browser_output.append(line.rstrip())
threading.Thread(target=collect_browser_output, daemon=True).start()
failed = False
def check(name, ok, detail=''):
    global failed
    if not ok: failed = True
    print(name, 'PASS' if ok else f'FAIL {str(detail)[:300]}', flush=True)
pg = None
try:
    # Verify the same config endpoint that the IDE's Web button consumes.
    request = Request(base + '/api/browser/config', headers={'Origin': base, 'Accept': 'application/json'})
    with urlopen(request, timeout=5) as response:
        browser_config = json.loads(response.read().decode('utf-8'))
    expected_url = f'ws://127.0.0.1:{browser_port}'
    if browser_config.get('token') != 't' or browser_config.get('url') != expected_url:
        raise RuntimeError(f'Remote Browser config mismatch: {browser_config!r}; expected url={expected_url!r} and configured token')
    print('Remote Browser config endpoint PASS', flush=True)

    # Fail with a precise HTTP/MIME diagnostic before the Worker import obscures
    # whether Pyodide is missing from node_modules or incorrectly served.
    try:
        with urlopen(base + '/node_modules/pyodide/pyodide.mjs', timeout=10) as response:
            content_type = response.headers.get_content_type()
            if response.status != 200 or content_type not in ('text/javascript', 'application/javascript'):
                raise RuntimeError(f'Unexpected Pyodide module response: HTTP {response.status}, Content-Type {content_type}')
            print('Pyodide module static asset PASS', flush=True)
    except Exception as error:
        raise RuntimeError(f'Pyodide module static asset unavailable at /node_modules/pyodide/pyodide.mjs: {error}') from error

    with sync_playwright() as p:
        pg = p.chromium.launch().new_page()
        try:
            pg.goto(base + '/tests/blank.html')
            for k, v in pg.evaluate(JS).items(): check(k, v is True, v)
            pg.on('dialog', lambda d: d.accept('t'))
            pg.goto(base + '/ide/?t=flask')
            pg.wait_for_function("document.querySelector('#status').textContent==='Ready'", timeout=60000)
            pg.evaluate("app => editor.setValue(app)", LOGIN)
            pg.click('#run')
            v = pg.frame_locator('#view iframe')
            v.locator('input[name=u]').fill('ada', timeout=90000)
            v.get_by_text('Sign in').click()
            v.get_by_text('hi ada').wait_for(timeout=15000)
            print('form, redirect and session PASS')
            v.get_by_text('sign out').click()
            v.get_by_text('Sign in').wait_for(timeout=15000)
            print('link navigation PASS')
            logs = pg.evaluate("agent.call('logs',{source:'network'})")
            check('agent sees requests', any('POST 302 /login' in e['text'] for e in logs), logs)
            pg.click('#stop')
            pg.wait_for_timeout(500)
            stopped = pg.evaluate("agent.call('python_request',{path:'/'}).then(()=>false,()=>true)")
            check('IDE Stop disposes Python server', stopped is True, stopped)
            pg.click('#run')
            pg.frame_locator('#view iframe').locator('input[name=u]').wait_for(timeout=120000)
            print('IDE Python rerun after Stop PASS', flush=True)
            pg.click('#stop')
            pg.click('#web')
            # The remote session starts on about:blank. Wait for its tab/address UI,
            # then navigate to a local fixture before requiring a rendered screencast
            # frame. An untouched about:blank page is not a reliable frame-readiness
            # condition across Chromium revisions.
            pg.wait_for_function(
                "document.querySelector('#view .rb-tabs button') && document.querySelector('#view input[aria-label=\"Address\"]')",
                timeout=15000,
            )
            address = pg.locator('#view input[aria-label="Address"]')
            address.fill(base + '/product.html')
            address.press('Enter')
            pg.wait_for_function("""() => {
                const canvas = document.querySelector('#view canvas');
                const address = document.querySelector('#view input[aria-label=\"Address\"]');
                const tabs = [...document.querySelectorAll('#view .rb-tabs button')].map(button => button.textContent || '');
                return Boolean(canvas && canvas.width > 300 && address?.value.includes('/product.html') && tabs.some(title => title.includes('Browser Runtime')));
            }""", timeout=30000)
            check('IDE web browser navigation and rendered frame', True)
        except Exception as error:
            failed = True
            try:
                browser_ui = pg.evaluate("""() => ({
                    viewText: document.querySelector('#view')?.innerText?.slice(0, 500) || '',
                    tabs: [...document.querySelectorAll('#view .rb-tabs button')].map(button => button.textContent || ''),
                    address: document.querySelector('#view input[aria-label=\"Address\"]')?.value || null,
                    canvas: (() => { const c = document.querySelector('#view canvas'); return c ? { width: c.width, height: c.height, rect: { width: c.getBoundingClientRect().width, height: c.getBoundingClientRect().height } } : null; })(),
                    webButtonDisabled: Boolean(document.querySelector('#web')?.disabled),
                    pythonServerTrace: window.__pythonServerTrace?.slice(-30) || [],
                })""")
            except Exception as diagnostic_error:
                browser_ui = f'diagnostics unavailable while browser context is open: {diagnostic_error}'
            print('FAIL', str(error)[:500], '| Browser UI:', browser_ui, '| Browser service output:', '\n'.join(browser_output[-20:]), flush=True)
except Exception as error:
    failed = True
    print('FAIL', str(error)[:500], '| Browser UI: unavailable (Playwright context not active) | Browser service output:', '\n'.join(browser_output[-20:]), flush=True)
finally:
    browser_server.kill()
    try: browser_server.wait(timeout=3)
    except subprocess.TimeoutExpired:
        browser_server.kill(); browser_server.wait(timeout=3)
    s.shutdown()
sys.exit(bool(failed))