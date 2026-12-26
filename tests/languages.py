import sys, threading
sys.path.insert(0, 'ide'); from serve import server
from playwright.sync_api import sync_playwright
s = server(0); threading.Thread(target=s.serve_forever, daemon=True).start()
JS = """async () => {
  const { LanguageRuntime, languages } = await import('/dist/browser.js'), out = {};
  for (const n in languages) { const r = await new LanguageRuntime(n).run(languages[n].sample).wait(); out[n] = r.status === 'completed' && r.stdout.includes('42') || [r.status, r.stderr.slice(-200)]; }
  const py = new LanguageRuntime('python'); await py.run('1').wait();
  out.error = (await py.run('1/0').wait()).status === 'failed';
  out.loop = (await py.run('while True: pass', { timeoutMs: 8000 }).wait()).status === 'timeout';
  out.recovers = (await py.run('print(1)').wait()).stdout === '1\\n';
  return out;
}"""
with sync_playwright() as p:
    pg = p.chromium.launch().new_page(); pg.goto(f'http://127.0.0.1:{s.server_port}/tests/blank.html')
    got = pg.evaluate(JS)
    for k, v in got.items(): print(k, 'PASS' if v is True else f'FAIL {v}')
    sys.exit(any(v is not True for v in got.values()))
