import functools, http.server, threading, json
from playwright.sync_api import sync_playwright
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.wasm': 'application/wasm'}
    def log_message(self, *a): pass
    def end_headers(self):
        for k, v in [('Cross-Origin-Opener-Policy','same-origin'),('Cross-Origin-Embedder-Policy','require-corp'),('Cross-Origin-Resource-Policy','same-origin')]: self.send_header(k, v)
        super().end_headers()
s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory='.'))
threading.Thread(target=s.serve_forever, daemon=True).start()
files = {
 'package.json': '{"name":"t"}',
 'h.js': "console.log(require('crypto').createHash('sha256').update('a').digest('hex').slice(0,12))",
 's.js': "const app=require('express')();app.get('/u/:id',(q,r)=>r.json({id:q.params.id}));app.listen(3000)",
 'index.html': '<div id="app"></div><script type="module" src="/main.js"></script>',
 'main.js': "document.querySelector('#app').textContent = 'vite works'"}
with sync_playwright() as p:
    pg = p.chromium.launch().new_page()
    pg.on('console', lambda m: m.type == 'error' and print('console:', m.text[:220]))
    pg.on('pageerror', lambda e: print('pageerror:', str(e)[:220]))
    pg.context.on('response', lambda r: r.status >= 400 and print('http', r.status, r.url[-120:]))
    pg.context.on('requestfailed', lambda r: print('reqfail', r.url[-120:], r.failure))
    def step(name, fn):
        try: print(name, fn())
        except Exception as e: print(name, 'FAIL', str(e).split('\n')[0][:200])
    pg.goto(f'http://127.0.0.1:{s.server_port}/v.html')
    step('boot', lambda: (pg.wait_for_function('window.ready', timeout=60000), 'ok')[1])
    if not pg.evaluate('!!window.ready'): raise SystemExit
    step('mount', lambda: pg.evaluate("f=>v.mount(Object.fromEntries(Object.entries(f).map(([n,c])=>[n,{file:{contents:c}}])))", files))
    run = "async([c,a])=>{const s=await start(c,a);const code=await Promise.race([s.exit,new Promise(r=>setTimeout(()=>r('timeout'),90000))]);return [code,s.out.slice(-160)]}"
    step('sha256', lambda: pg.evaluate(run, ['node', ['h.js']]))
    step('npm install', lambda: pg.evaluate(run, ['npm', ['install', 'express', 'vite']]))
    step('express', lambda: pg.evaluate("async()=>{const r=new Promise(ok=>{const off=v.on('server-ready',(p,u)=>{if(p===3000){off();ok(u)}})});const s=await start('node',['s.js']);const u=await Promise.race([r,new Promise((_,no)=>setTimeout(()=>no(new Error('not ready '+s.out.slice(-200))),30000))]);const U=new URL(u,location.href);U.pathname=U.pathname.replace(/\\/$/,'')+'/u/7';const x=await fetch(U);const t=await x.text();s.p.kill();return [x.status,t.slice(0,80)]}"))
    step('vite start', lambda: pg.evaluate("async()=>{const r=new Promise(ok=>{const off=v.on('server-ready',(p,u)=>{if(p===5173){off();ok(u)}})});window.vs=await start('npx',['vite','--port','5173']);f.src=await Promise.race([r,new Promise((_,no)=>setTimeout(()=>no(new Error('not ready '+vs.out.slice(-200))),60000))]);return vs.out.match(/VITE v[\\d.]+/)?.[0]??vs.out.slice(-120)}"))
    step('vite preview', lambda: (pg.frame_locator('#f').get_by_text('vite works').wait_for(timeout=30000), 'rendered')[1])
    files['main.js']=files['main.js'].replace('works','updated')
    step('vite version', lambda: pg.evaluate(run, ['node', ['-p', "require('./node_modules/vite/package.json').version"]]))
    step('vite write', lambda: pg.evaluate("async c=>{await v.fs.writeFile('main.js',c);return (await v.fs.readFile('main.js','utf-8')).slice(-10)}", files['main.js']))
    step('live update', lambda: (pg.frame_locator('#f').get_by_text('vite updated').wait_for(timeout=30000), 'ok')[1])
    step('guest write', lambda: (pg.evaluate(run, ['node', ['-e', "require('fs').writeFileSync('main.js', document_js)".replace('document_js', json.dumps(files['main.js'].replace('updated','guest')))]]), pg.frame_locator('#f').get_by_text('vite guest').wait_for(timeout=30000), 'ok')[2])
