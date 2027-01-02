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
window.diags = []; window.rt = new VivariRuntime(await Vivari.boot(), '/app', { onDiagnostic: event => window.diags.push(event) });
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
  // Regression: build and start from different working directories while the
  // app resolves dist/src/data relative to each ESM module, not process.cwd().
  const packageJson = {
    name: 'module-relative-preview-probe',
    private: true,
    type: 'module',
    scripts: {
      build: 'node --experimental-strip-types scripts/build.ts',
      start: 'cd server && node --experimental-strip-types index.ts'
    }
  };
  const relativeFiles = {
    'package.json': JSON.stringify(packageJson),
    'src/index.html': '<!doctype html><h1>module-relative-preview-ok</h1>',
    'vendor/vue.js': "globalThis.__module_relative_vue_asset__ = 'loaded';",
    'data/message.txt': 'module-relative-data-ok',
    'scripts/build.ts': [
      "import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
      "import { dirname, resolve } from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      'const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));',
      "const ROOT = resolve(SCRIPT_DIR, '..');",
      "const SRCDIR = resolve(ROOT, 'src');",
      "const DISTDIR = resolve(ROOT, 'dist');",
      "mkdirSync(resolve(DISTDIR, 'vendor'), { recursive: true });",
      "writeFileSync(resolve(DISTDIR, 'index.html'), readFileSync(resolve(SRCDIR, 'index.html')));",
      "writeFileSync(resolve(DISTDIR, 'vendor/vue.js'), readFileSync(resolve(ROOT, 'vendor/vue.js')));"
    ].join('\n'),
    'server/index.ts': [
      "import { createServer } from 'node:http';",
      "import { existsSync, readFileSync } from 'node:fs';",
      "import { dirname, extname, resolve } from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      'const SERVER_DIR = dirname(fileURLToPath(import.meta.url));',
      "const ROOT = resolve(SERVER_DIR, '..');",
      "const DISTDIR = resolve(ROOT, 'dist');",
      "const SRCDIR = resolve(ROOT, 'src');",
      "const DATA_DIR = resolve(ROOT, 'data');",
      "const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };",
      "createServer((req, res) => {",
      "  const pathname = new URL(req.url || '/', 'http://localhost').pathname;",
      "  if (pathname === '/__runtime') {",
      "    res.setHeader('content-type', 'application/json');",
      "    return res.end(JSON.stringify({ cwd: process.cwd(), entrypoint: fileURLToPath(import.meta.url), dist: DISTDIR, src: SRCDIR, data: DATA_DIR }));",
      "  }",
      "  if (pathname === '/__data') {",
      "    res.setHeader('content-type', 'text/plain; charset=utf-8');",
      "    return res.end(readFileSync(resolve(DATA_DIR, 'message.txt')));",
      "  }",
      "  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));",
      "  const target = resolve(DISTDIR, relative);",
      "  if (!target.startsWith(DISTDIR + '/')) { res.statusCode = 403; return res.end('forbidden'); }",
      "  if (existsSync(target)) {",
      "    res.setHeader('content-type', types[extname(target)] || 'application/octet-stream');",
      "    return res.end(readFileSync(target));",
      "  }",
      "  if (!relative.startsWith('vendor/')) {",
      "    res.setHeader('content-type', 'text/html; charset=utf-8');",
      "    return res.end(readFileSync(resolve(DISTDIR, 'index.html')));",
      "  }",
      "  res.statusCode = 404; return res.end('asset not found');",
      "}).listen(3472);"
    ].join('\n'),
    'server/index.js': "throw new Error('STALE_COMPILED_ENTRYPOINT_WAS_EXECUTED');"
  };
  for (const [name, contents] of Object.entries(relativeFiles)) await rt.writeFile(name, contents);
  const buildResult = await run('npm', ['run', 'build'], { timeoutMs: 60000 });
  if (buildResult.status !== 'completed' || buildResult.exitCode !== 0) {
    throw new Error('module-relative fixture build failed: ' + buildResult.stdout.slice(-500) + buildResult.stderr.slice(-500));
  }
  const appServer = rt.exec('npm', ['start'], { timeoutMs: 120000 });
  await rt.waitForPort(3472, 60000);
  const home = await rt.request(3472, '/');
  const vue = await rt.request(3472, '/vendor/vue.js');
  const data = await rt.request(3472, '/__data');
  const runtimeInfo = JSON.parse((await rt.request(3472, '/__runtime')).body);
  const startupDiagnostic = window.diags.filter(event =>
    event.message === 'Vivari npm lifecycle script resolved from package.json' &&
    event.details.scriptName === 'start' &&
    event.details.execution === 'process').at(-1);
  if (home.status !== 200 || !home.body.includes('module-relative-preview-ok')) throw new Error('module-relative SPA index failed: ' + JSON.stringify(home));
  if (vue.status !== 200 || !vue.body.includes('__module_relative_vue_asset__')) throw new Error('/vendor/vue.js was not served from the module-relative dist directory: ' + JSON.stringify(vue));
  if (data.status !== 200 || data.body !== 'module-relative-data-ok') throw new Error('module-relative DATA_DIR lookup failed: ' + JSON.stringify(data));
  if (!runtimeInfo.cwd.endsWith('/server') || !runtimeInfo.entrypoint.endsWith('/server/index.ts') || !runtimeInfo.dist.endsWith('/dist') || !runtimeInfo.src.endsWith('/src') || !runtimeInfo.data.endsWith('/data')) {
    throw new Error('runtime module locations were not resolved independently of process.cwd(): ' + JSON.stringify(runtimeInfo));
  }
  if (!startupDiagnostic || startupDiagnostic.details.scriptEntrypointPath !== '/app/server/index.ts' || startupDiagnostic.details.scriptEntrypointExists !== true || startupDiagnostic.details.alternateEntrypointPath !== '/app/server/index.js' || startupDiagnostic.details.alternateEntrypointExists !== true) {
    throw new Error('Vivari did not report the exact npm start entrypoint: ' + JSON.stringify(startupDiagnostic));
  }
  out.moduleRelativePaths = { buildCwd: '/app', startCwd: runtimeInfo.cwd, entrypoint: runtimeInfo.entrypoint, vueStatus: vue.status, data: data.body };
  appServer.kill();
  await appServer.wait();
  console.log('Vivari module-relative dist/src/data paths, different build/start cwd, /vendor/vue.js and npm source-entrypoint verification PASS', flush=True);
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
