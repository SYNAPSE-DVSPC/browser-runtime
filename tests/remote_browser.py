# Drives the remoteBrowser() component against a local login site. Needs `npm run build`.
import http.server, os, re, queue, subprocess, sys, threading
from playwright.sync_api import sync_playwright
CSS = '<style>input,button,a{position:absolute;left:20px;width:200px;height:30px}</style>'
PAGES = {
 '/': '<title>login</title>' + CSS + '<form method="post" action="/login"><input name="u" style="top:20px"><input name="p" type="password" style="top:60px"><button style="top:100px">Sign in</button></form><a href="#" style="top:150px" onclick="window.open(\'/popup\');return false">popup</a><a href="#" style="top:200px" onclick="document.title=confirm(\'sure?\')?\'confirmed\':\'no\';return false">confirm</a>',
 '/popup': '<title>oauth popup</title><script>setTimeout(()=>close(),2500)</script>',
 '/app': '<style>#b{display:flex;flex-direction:column;width:800px;height:600px}</style><div id="b"></div>'}
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {'.js': 'text/javascript'}
    def log_message(self, *a): pass
    def page(self, code, body, headers=()):
        self.send_response(code)
        for k, v in (('Content-Type', 'text/html'), *headers): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body.encode())
    def do_GET(self):
        if self.path.startswith('/dist/'): return super().do_GET()
        if self.path == '/account': ok = 'sid=1' in self.headers.get('Cookie', ''); return self.page(200, f"<title>{'signed in as ada' if ok else 'no session'}</title>")
        self.page(200, PAGES.get(self.path, ''))
    def do_POST(self):
        ok = self.rfile.read(int(self.headers['Content-Length'])) == b'u=ada&p=Secret-1'
        self.page(303 if ok else 401, '', [('Location', '/account'), ('Set-Cookie', 'sid=1; HttpOnly; Path=/')] if ok else [])
site = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=site.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{site.server_port}'
def start(**extra):
    p = subprocess.Popen(
        ['node', 'server/browser-server.mjs'],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        encoding='utf-8', errors='replace', bufsize=1,
        env={**os.environ, 'BROWSER_PORT': '0', 'BROWSER_TOKEN': 't', 'BROWSER_ORIGINS': base, **extra},
    )
    startup = queue.Queue(maxsize=1)
    def read_startup_line():
        startup.put(p.stdout.readline() if p.stdout else '')
    threading.Thread(target=read_startup_line, daemon=True).start()
    try:
        line = startup.get(timeout=45).strip()
    except queue.Empty:
        code = p.poll()
        if code is None:
            p.kill()
        p.wait(timeout=5)
        raise RuntimeError(f'Remote Browser service did not report readiness within 45 seconds (exit {code})')
    match = re.search(r'Remote Browser service listening on 127\.0\.0\.1:(\d+)', line)
    if not match:
        code = p.poll()
        if code is None:
            p.kill()
        p.wait(timeout=5)
        raise RuntimeError(f'Remote Browser service failed to report its WebSocket endpoint (exit {code}): {line or "no startup output"}')
    port = int(match.group(1))
    if not 1 <= port <= 65535:
        if p.poll() is None:
            p.kill()
        p.wait(timeout=5)
        raise RuntimeError(f'Remote Browser service reported an invalid port: {port}')
    return p, f'ws://127.0.0.1:{port}'
open_js = "async([url,token])=>{const{remoteBrowser}=await import('/dist/browser.js');window.rb=remoteBrowser(document.querySelector('#b'),{url,token})}"
servers = []
try:
    servers.append(start(BROWSER_ALLOW_PRIVATE='1'))
    servers.append(start())
    with sync_playwright() as p:
        pg = p.chromium.launch().new_page(); pg.on('dialog', lambda d: d.accept())
        tab = lambda name: pg.locator('.rb-tabs button', has_text=name).wait_for(timeout=20000)
        click = lambda y: (pg.locator('canvas').click(position={'x': 100, 'y': y}), pg.wait_for_timeout(300))
        pg.goto(base + '/app'); pg.evaluate(open_js, [servers[0][1], 't'])
        pg.wait_for_function("document.querySelector('.rb-tabs button')")
        bar = pg.locator('input[aria-label=Address]'); bar.fill(base + '/'); bar.press('Enter'); tab('login'); pg.wait_for_timeout(800)
        click(35); pg.keyboard.type('ada', delay=40); click(75); pg.keyboard.type('Secret-1', delay=40); click(115); tab('signed in as ada'); print('login form PASS')
        pg.click('[data-a=reload]'); pg.wait_for_timeout(1000); tab('signed in as ada'); print('session cookie PASS')
        pg.click('[data-a=back]'); tab('login'); pg.wait_for_timeout(800); print('back PASS')
        click(165); tab('oauth popup'); print('popup opens as tab PASS'); tab('login'); pg.wait_for_function("document.querySelectorAll('.rb-tabs button').length===3", timeout=20000); print('popup closes PASS')
        pg.wait_for_timeout(800); click(215); tab('confirmed'); print('confirm dialog PASS')
        pg.evaluate(open_js, [servers[1][1], 't']); pg.wait_for_function("document.querySelector('.rb-tabs button')")
        bar.fill(base + '/'); bar.press('Enter'); pg.wait_for_function("document.querySelector('input').value.includes('BLOCKED_BY_CLIENT')"); print('private network blocked PASS')
        pg.evaluate(open_js, [servers[0][1], 'wrong']); pg.wait_for_function("document.querySelector('input').value.includes('authentication failed')"); print('bad token rejected PASS')
finally:
    for process, _ in servers:
        if process.poll() is None:
            process.terminate()
            try: process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill(); process.wait(timeout=5)
    site.shutdown()
    site.server_close()
