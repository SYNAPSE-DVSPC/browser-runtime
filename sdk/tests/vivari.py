# Browser test of VivariRuntime. First: sh scripts/setup-vivari.sh && npm run build
import functools, http.server, threading, shutil, sys, re
from playwright.sync_api import sync_playwright
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.wasm': 'application/wasm'}
    def log_message(self, *a): pass
    def end_headers(self):
        for k, v in [('Cross-Origin-Opener-Policy', 'same-origin'), ('Cross-Origin-Embedder-Policy', 'require-corp'), ('Cross-Origin-Resource-Policy', 'same-origin')]: self.send_header(k, v)
        super().end_headers()
shutil.copy('dist/browser.js', '.vivari/browser.js')
open('.vivari/a.html', 'w').write('''<!doctype html><iframe id="f"></iframe><script type="module">
import { VivariRuntime } from './browser.js';
import { Vivari } from './node_modules/@vivari/core/dist/index.js';
window.rt = new VivariRuntime(await Vivari.boot(), '/app');
rt.attachPreview(document.querySelector('#f'));
</script>''')
s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory='.vivari'))
threading.Thread(target=s.serve_forever, daemon=True).start()
JS = r"""async () => {
  const out = {}, run = (c, a, o) => rt.exec(c, a, o).wait();
  const files = {
    'package.json': '{"name":"t"}',
    'h.js': "console.log(require('crypto').createHash('sha256').update('a').digest('hex').slice(0,12))",
    's.js': "const app=require('express')();app.get('/u/:id',(q,r)=>r.json({id:q.params.id}));app.listen(3000)",
    'index.html': '<div id="app"></div><script type="module" src="/main.js"></script>',
    'main.js': "document.querySelector('#app').textContent = 'vite works'",
  };
  for (const [n, c] of Object.entries(files)) await rt.writeFile(n, c);
  out.sha = (await run('node', ['h.js'])).stdout.trim();
  const e = await run('node', ['-e', 'process.exit(3)']); out.exit = [e.status, e.exitCode];
  out.loop = (await run('node', ['-e', 'for(;;){}'], { timeoutMs: 3000 })).status;
  out.afterLoop = (await run('node', ['h.js'], { timeoutMs: 20000 })).status;
  out.npmVersion = await rt.preparePackageManager();
  out.install = (await run('npm', ['install', 'express', 'vite'], { timeoutMs: 150000 })).exitCode;
  const sv = rt.exec('node', ['s.js']); await rt.waitForPort(3000);
  const x = await rt.request(3000, '/u/7'); out.express = [x.status, x.body]; sv.kill(); out.killed = (await sv.wait()).status;
  window.vite = rt.exec('npx', ['vite', '--port', '5173']); await rt.waitForPort(5173, 60000);
  document.querySelector('#f').src = rt.url(5173);
  return out;
}"""
with sync_playwright() as p:
    pg = p.chromium.launch().new_page()
    pg.goto(f'http://127.0.0.1:{s.server_port}/a.html'); pg.wait_for_function('window.rt', timeout=60000)
    got = pg.evaluate(JS); print(got)
    want = {'sha': 'ca978112ca1b', 'exit': ['failed', 3], 'loop': 'timeout', 'afterLoop': 'completed', 'install': 0, 'express': [200, '{"id":"7"}'], 'killed': 'cancelled'}
    bad = [k for k in want if got[k] != want[k]]
    if not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][\w.-]+)?', got.get('npmVersion', '')): bad.append('npmVersion')
    v = pg.frame_locator('#f')
    try: v.get_by_text('vite works').wait_for(timeout=30000); print('vite preview PASS')
    except Exception:
        print('url', pg.evaluate('rt.url(5173)'), 'body', repr(v.locator('body').inner_html()[:200]), 'vite', repr(pg.evaluate('vite.stdout.text.slice(-300)'))); raise
    pg.evaluate("""rt.writeFile('main.js', "document.querySelector('#app').textContent = 'vite updated'")""")
    try: v.get_by_text('vite updated').wait_for(timeout=30000); print('live update PASS')
    except Exception: print('live update FAIL')
    print('FAIL ' + str(bad) if bad else 'adapter PASS'); sys.exit(bool(bad))
