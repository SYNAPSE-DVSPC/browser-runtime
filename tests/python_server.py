# Flask and FastAPI through the SDK and IDE, plus the IDE's Web button. Needs setup-vivari.sh and network access to PyPI.
import os, subprocess, sys, threading
sys.path.insert(0, 'ide'); from serve import server
from playwright.sync_api import sync_playwright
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
  for (const [n, p] of Object.entries(pythonServers)) {
    const srv = await PythonServer.start(p.sample, p);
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
  const asgi = await PythonServer.start(cookieApp, { packages: ['fastapi'] });
  await asgi.request('/set');
  out.asgiCookies = JSON.parse((await asgi.request('/read')).body).sid === 'cookie-ok';
  asgi.dispose();
  return out;
}"""
browser_server = subprocess.Popen(['node', 'server/browser-server.mjs'], stdout=subprocess.PIPE, text=True, env={**os.environ, 'BROWSER_TOKEN': 't', 'BROWSER_ORIGINS': base})
browser_server.stdout.readline()
failed = False
def check(name, ok, detail=''):
    global failed
    if not ok: failed = True
    print(name, 'PASS' if ok else f'FAIL {str(detail)[:300]}', flush=True)
try:
    with sync_playwright() as p:
        pg = p.chromium.launch().new_page(); pg.goto(base + '/tests/blank.html')
        for k, v in pg.evaluate(JS).items(): check(k, v is True, v)
        pg.on('dialog', lambda d: d.accept('t'))
        pg.goto(base + '/ide/?t=flask'); pg.wait_for_function("document.querySelector('#status').textContent==='Ready'", timeout=60000)
        pg.evaluate("app => editor.setValue(app)", LOGIN); pg.click('#run'); v = pg.frame_locator('#view iframe')
        v.locator('input[name=u]').fill('ada', timeout=90000); v.get_by_text('Sign in').click(); v.get_by_text('hi ada').wait_for(timeout=15000); print('form, redirect and session PASS')
        v.get_by_text('sign out').click(); v.get_by_text('Sign in').wait_for(timeout=15000); print('link navigation PASS')
        logs = pg.evaluate("agent.call('logs',{source:'network'})"); check('agent sees requests', any('POST 302 /login' in e['text'] for e in logs), logs)
        pg.click('#stop'); pg.wait_for_timeout(500)
        stopped = pg.evaluate("agent.call('python_request',{path:'/'}).then(()=>false,()=>true)")
        check('IDE Stop disposes Python server', stopped is True, stopped)
        pg.click('#run'); pg.frame_locator('#view iframe').locator('input[name=u]').wait_for(timeout=120000)
        print('IDE Python rerun after Stop PASS', flush=True)
        pg.click('#stop')
        pg.click('#web'); pg.wait_for_function("document.querySelector('.rb-tabs button') && document.querySelector('#view canvas').width > 300", timeout=30000); check('IDE web browser', True)
except Exception as error:
    failed = True; print('FAIL', str(error)[:500], flush=True)
finally:
    browser_server.kill(); s.shutdown()
sys.exit(bool(failed))
