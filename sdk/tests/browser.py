import functools, http.server, threading, sys, os
from playwright.sync_api import sync_playwright
class Q(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory='.'))
threading.Thread(target=srv.serve_forever, daemon=True).start()
failed = False
with sync_playwright() as p:
    browser_names = ['chromium'] if os.environ.get('CI') else ['chromium', 'firefox', 'webkit']
    for name in browser_names:
        try: b = getattr(p, name).launch()
        except Exception as e:
            print(name, 'NOT TESTED (not installed):', e)
            if os.environ.get('CI'): failed = True
            continue
        try:
            pg = b.new_page(); pg.goto(f'http://127.0.0.1:{srv.server_port}/playground/')
            pg.click('#run'); v = pg.frame_locator('#view'); v.get_by_text('Clicked 0 times').click(timeout=90000); v.get_by_text('Clicked 1 times').wait_for()
            pg.fill('#code', pg.input_value('#code').replace('Clicked', 'Pressed'))
            # Wait for the debounced editor write before asserting that the watched
            # server restarted and the iframe fetched the new bundle.
            pg.wait_for_function("window.rt && rt.fs.readText('/workspace/client.tsx').includes('Pressed')", timeout=10000)
            v.get_by_text('Pressed 0 times').wait_for(timeout=30000)
            pg.select_option('#tpl', 'vue'); pg.click('#run'); v.get_by_text('Clicked 0 times').click(timeout=90000); v.get_by_text('Clicked 1 times').wait_for()
            got = pg.evaluate("""async()=>{await rt.exec('npm',['install','buffer']).wait();
              rt.fs.writeFile('/workspace/net.js',`console.log(Buffer.from('hi').toString('base64'));fetch('http://localhost:${location.port}/README.md',{mode:'no-cors'}).then(()=>process.exit(0),()=>process.exit(7));setTimeout(()=>{},3000)`);
              const r=await rt.exec('node',['net.js']).wait();return [r.stdout,r.exitCode]}""")
            assert got == ['aGk=\n', 7], got
            print(pg.evaluate("""async()=>{const t=async f=>{const a=performance.now();await f();return Math.round(performance.now()-a)};
              return {write1000filesMs:await t(()=>{for(let i=0;i<1000;i++)rt.fs.writeFile('/workspace/b'+i,'x')}),processRunMs:await t(async()=>{rt.fs.writeFile('/workspace/n.js','1');await rt.exec('node',['n.js']).wait()})}}"""))
            r = pg.evaluate("""async()=>{const go=async c=>{rt.fs.writeFile('/workspace/t.js',c);return (await rt.exec('node',['t.js'],{timeoutMs:1500}).wait()).status};
              return [await go('for(;;){}'), await go('Promise.reject(new Error("x"))'), await go('process.exit(0)')]}""")
            assert r == ['timeout', 'failed', 'completed'], r
            pg.evaluate("async()=>{rt.fs.writeFile('/workspace/keep.txt','saved');await rt.save()}")
            # The preview iframe can have browser-specific load-event timing. This test
            # verifies runtime reinitialisation and IndexedDB restoration, not that every
            # nested frame has fired its load event. Wait for navigation commit, then for
            # the playground's own readiness signal (Run is enabled after SW readiness).
            pg.reload(wait_until='commit')
            pg.wait_for_function("window.rt && document.querySelector('#run') && !document.querySelector('#run').disabled", timeout=30000)
            assert pg.evaluate("async()=>{await rt.load();return rt.fs.readText('/workspace/keep.txt')}") == 'saved'
            print(name, 'PASS')
        except Exception as e: failed = True; print(name, 'FAIL', e)
        b.close()
sys.exit(failed)
