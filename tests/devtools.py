# Dev tools for the remote browser (component + Node agent client) and the IDE (window.agent + panel).
import http.server, json, os, queue, re, subprocess, sys, threading
sys.path.insert(0, 'ide'); from serve import server
from playwright.sync_api import sync_playwright
PAGE = b"""<title>t</title><button onclick="this.textContent='clicked'">Go</button><input id=q aria-label=query><script>console.log('hello log'); fetch('/missing'); throw new Error('boom')</script>"""
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        self.send_response(200 if self.path == '/' else 404); self.send_header('Content-Type', 'text/html'); self.end_headers()
        if self.path == '/': self.wfile.write(PAGE)
site = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
site_thread = threading.Thread(target=site.serve_forever, name='devtools-fixture-http', daemon=True)
site_thread.start()
url = f'http://127.0.0.1:{site.server_port}/'
s = server(0)
ide_thread = threading.Thread(target=s.serve_forever, name='devtools-ide-http', daemon=True)
ide_thread.start()
base = f'http://127.0.0.1:{s.server_port}'
def start_browser_server():
    process = subprocess.Popen(
        ['node', 'server/browser-server.mjs'],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        encoding='utf-8', errors='replace', bufsize=1,
        env={
            **os.environ,
            'BROWSER_PORT': '0',
            'BROWSER_TOKEN': 't',
            'BROWSER_ORIGINS': base,
            # This test intentionally targets a local fixture server. The
            # production/default egress policy remains private-network denying.
            'BROWSER_ALLOW_PRIVATE': '1',
        },
    )
    startup = queue.Queue(maxsize=1)
    def read_startup_line():
        startup.put(process.stdout.readline() if process.stdout else '')
    threading.Thread(target=read_startup_line, daemon=True).start()
    try:
        line = startup.get(timeout=45).strip()
    except queue.Empty:
        code = process.poll()
        if code is None:
            process.kill()
        process.wait(timeout=5)
        raise RuntimeError(f'Remote Browser service did not report readiness within 45 seconds (exit {code})')
    match = re.search(r'Remote Browser service listening on 127\.0\.0\.1:(\d+)', line)
    if not match:
        code = process.poll()
        if code is None:
            process.kill()
        process.wait(timeout=5)
        raise RuntimeError(f'Remote Browser service failed to report its WebSocket endpoint (exit {code}): {line or "no startup output"}')
    port = int(match.group(1))
    if not 1 <= port <= 65535:
        if process.poll() is None:
            process.kill()
        process.wait(timeout=5)
        raise RuntimeError(f'Remote Browser service reported an invalid port: {port}')
    return process, f'ws://127.0.0.1:{port}'

bs, browser_ws = start_browser_server()
AGENT = """import('./server/agent-client.mjs').then(async ({ connectAgent }) => {
  const a = await connectAgent(process.argv[2], 't');
  await a.command('navigate', { url: process.argv[1] }); await a.command('click', { selector: 'text=Go' }); await a.command('fill', { selector: '#q', value: 'hi' });
  await new Promise(r => setTimeout(r, 800));
  const result = { tree: (await a.command('snapshot')).tree, value: await a.command('evaluate', { expression: 'document.querySelector("#q").value' }), errors: (await a.command('logs', { level: 'error' })).map(e => e.text), shot: (await a.command('screenshot')).jpeg.length > 1000 };
  const disconnected = a.command('evaluate', { expression: 'new Promise(()=>{})' }).then(()=>false,()=>true);
  setTimeout(()=>a.close(),100); result.disconnectRejectsPending = await disconnected;
  console.log(JSON.stringify(result));
});"""
failed = False
def check(name, ok, detail=''):
    global failed
    if not ok: failed = True
    print(name, 'PASS' if ok else f'FAIL {str(detail)[:300]}', flush=True)
try:
    r = subprocess.run(['node', '-e', AGENT, url, browser_ws], capture_output=True, text=True, timeout=60)
    try:
        got = json.loads(r.stdout or '{}')
    except json.JSONDecodeError:
        got = {}
    text = ' '.join(got.get('errors', []))
    detail = {'returncode': r.returncode, 'stdout': r.stdout, 'stderr': r.stderr, 'result': got}
    check('agent client: snapshot, click, fill, evaluate, screenshot', r.returncode == 0 and 'clicked' in got.get('tree', '') and got.get('value') == 'hi' and got.get('shot'), detail)
    check('agent client: page error and 404 captured', 'boom' in text and '404' in text, detail)
    check('agent client: disconnect rejects pending commands', got.get('disconnectRejectsPending') is True, detail)
    with sync_playwright() as p:
        pg = p.chromium.launch().new_page(viewport={'width': 1360, 'height': 800}); pg.goto(base + '/tests/blank.html')
        pg.evaluate("async([url,token])=>{const{remoteBrowser}=await import('/dist/browser.js');document.body.innerHTML='<div id=b style=\"display:flex;flex-direction:column;height:600px\"></div>';window.rb=remoteBrowser(document.querySelector('#b'),{url,token})}", [browser_ws, 't'])
        pg.evaluate("u=>rb.tools.call('navigate',{url:u})", url); pg.click('.rb-dev')
        pg.locator('.dt-list').get_by_text('hello log').wait_for(timeout=10000)
        pg.fill('.dt-eval', '1+41'); pg.press('.dt-eval', 'Enter'); pg.locator('.dt-list > div').filter(has_text=re.compile(r'^\[eval\] > 1\+41\s+42$')).wait_for(timeout=10000); check('browser DevTools panel and eval', True)
        # This test uses the legacy editable starter and its Count 0 preview. The
        # default vanilla template now targets the Browser Runtime's `vanilla ok`
        # server starter, so select Vivari explicitly for this fixture.
        pg.goto(base + '/ide/?t=vanilla&runtime=vivari')
        pg.wait_for_function("""() => {
          const status = document.querySelector('#status')?.textContent?.trim();
          const run = document.querySelector('#run');
          const mode = document.querySelector('#runtime-mode');
          return status === 'Ready' && !!run && !run.disabled && mode?.value === 'vivari' && !!window.rt && !!window.term && !!window.agent;
        }""", timeout=150000)
        # Match tests/ide.py: the Ready label alone does not prove the Vivari
        # shell has emitted its prompt and is accepting commands.
        pg.wait_for_function("() => Array.from({length:window.term?.buffer?.active?.length || 0},(_,i)=>window.term.buffer.active.getLine(i).translateToString(true)).some(line => line.includes('vanilla'))", timeout=30000)
        uploaded = pg.evaluate("agent.call('upload_files',{files:[{path:'agent-upload/src/Agent.jsx',content:'export default function Agent(){ return <h1>agent upload</h1> }'},{path:'agent-upload/public/asset.bin',contentBase64:'AAEC/w=='}]})")
        pg.wait_for_function("async () => (await rt.readText('agent-upload/src/Agent.jsx')).includes('agent upload')")
        check('IDE AI agent uploads nested source and binary files through HTTP endpoint', uploaded['filesWritten'] == 2 and uploaded['bytesWritten'] > 0, uploaded)
        pg.locator('#upload-files-input').set_input_files({'name': 'manual-upload.txt', 'mimeType': 'text/plain', 'buffer': b'uploaded from picker'})
        try:
            pg.wait_for_function(
                "document.querySelector('#status')?.textContent?.startsWith('Upload complete') || document.querySelector('#status')?.textContent === 'Upload failed'",
                timeout=30000,
            )
        except Exception as error:
            picker_status = pg.locator('#status').inner_text()
            upload_logs = pg.evaluate("agent.call('logs',{source:'upload',limit:20})")
            check('IDE file picker uploads into current workspace', False, {'status': picker_status, 'error': str(error), 'uploadLogs': upload_logs})
        else:
            picker_status = pg.locator('#status').inner_text()
            if picker_status.startswith('Upload complete'):
                try:
                    # readText rejects with ENOENT while the upload is still queued;
                    # Playwright treats a rejected async predicate as a test failure
                    # instead of polling again, so treat a missing file as not-ready.
                    pg.wait_for_function("async () => { try { return (await rt.readText('manual-upload.txt')) === 'uploaded from picker'; } catch { return false; } }", timeout=10000)
                    check('IDE file picker uploads into current workspace', True)
                except Exception as error:
                    upload_logs = pg.evaluate("agent.call('logs',{source:'upload',limit:20})")
                    check('IDE file picker uploads into current workspace', False, {'status': picker_status, 'error': str(error), 'uploadLogs': upload_logs})
            else:
                upload_logs = pg.evaluate("agent.call('logs',{source:'upload',limit:20})")
                check('IDE file picker uploads into current workspace', False, {'status': picker_status, 'uploadLogs': upload_logs})
        pg.click('#run')
        pg.wait_for_function("() => Array.from({length:window.term?.buffer?.active?.length || 0},(_,i)=>window.term.buffer.active.getLine(i).translateToString(true)).join(' ').includes('Preparing Vivari npm package manager…')", timeout=30000)
        pg.wait_for_function("() => Array.from({length:window.term?.buffer?.active?.length || 0},(_,i)=>window.term.buffer.active.getLine(i).translateToString(true)).join(' ').includes('ready. Installing project dependencies')", timeout=150000)
        v = pg.frame_locator('#view iframe')
        try:
            v.get_by_text('Count 0').wait_for(timeout=150000)
        except Exception as error:
            try:
                terminal_tail = pg.evaluate("() => Array.from({length:window.term?.buffer?.active?.length || 0},(_,i)=>window.term.buffer.active.getLine(i).translateToString(true)).join(' ')")[-10000:]
            except Exception as diagnostic_error:
                terminal_tail = f'<terminal unavailable: {diagnostic_error}>'
            try:
                preview_body = v.locator('body').inner_text(timeout=5000)[:5000]
            except Exception as diagnostic_error:
                preview_body = f'<preview body unavailable: {diagnostic_error}>'
            try:
                frame_src = pg.locator('#view iframe').get_attribute('src')
            except Exception:
                frame_src = None
            try:
                runtime_logs = pg.evaluate("agent.call('logs',{limit:100})")
            except Exception as diagnostic_error:
                runtime_logs = f'<runtime logs unavailable: {diagnostic_error}>'
            try:
                runtime_state = pg.evaluate("window.rt?.inspect?.() ?? null")
            except Exception as diagnostic_error:
                runtime_state = f'<runtime inspect unavailable: {diagnostic_error}>'
            diagnostics = {
                'error': str(error),
                'status': pg.locator('#status').inner_text(),
                'runtimeMode': pg.locator('#runtime-mode').input_value(),
                'runDisabled': pg.locator('#run').is_disabled(),
                'previewFrame': frame_src,
                'previewBody': preview_body,
                'terminalTail': terminal_tail,
                'runtimeState': runtime_state,
                'runtimeLogs': runtime_logs,
            }
            print('IDE DevTools preview diagnostics: ' + json.dumps(diagnostics, default=str), flush=True)
            raise
        pg.evaluate("""agent.call('write_file',{path:'main.js',content:"console.log('from app');document.body.append('edited');setTimeout(()=>{throw new Error('app boom')},200)"})""")
        v.get_by_text('edited').wait_for(timeout=30000); pg.wait_for_timeout(1500)
        logs = pg.evaluate("agent.call('logs',{source:'preview'})")
        check('IDE agent sees preview console and errors', any('from app' in e['text'] for e in logs) and any('app boom' in e['text'] and e['level'] == 'error' for e in logs), logs)
        run = pg.evaluate("agent.call('run',{command:'node',args:['-e','process.exit(3)']})"); check('IDE agent gets exit codes', run['exitCode'] == 3, run)
        pg.click('#dev'); pg.locator('#devpanel .dt-list').get_by_text('from app').first.wait_for(timeout=5000); check('IDE DevTools panel', True)
except Exception as e:
    failed = True; print('FAIL', str(e)[:500])
finally:
    if bs.poll() is None:
        bs.terminate()
        try: bs.wait(timeout=5)
        except subprocess.TimeoutExpired:
            bs.kill(); bs.wait(timeout=5)
    if bs.stdout: bs.stdout.close()
    # Stop each accept loop before closing its socket. server() owns a separate
    # preview HTTP server thread as well as the IDE HTTP server.
    site.shutdown(); site_thread.join(timeout=5); site.server_close()
    s.shutdown(); ide_thread.join(timeout=5); s.server_close()
    preview_server = getattr(s, 'preview_server', None)
    preview_thread = getattr(s, 'preview_thread', None)
    if preview_server:
        preview_server.shutdown()
        if preview_thread:
            preview_thread.join(timeout=5)
        preview_server.server_close()
sys.exit(bool(failed))
)", timeout=30000)
        uploaded = pg.evaluate("agent.call('upload_files',{files:[{path:'agent-upload/src/Agent.jsx',content:'export default function Agent(){ return <h1>agent upload</h1> }'},{path:'agent-upload/public/asset.bin',contentBase64:'AAEC/w=='}]})")
        pg.wait_for_function("async () => (await rt.readText('agent-upload/src/Agent.jsx')).includes('agent upload')")
        check('IDE AI agent uploads nested source and binary files through HTTP endpoint', uploaded['filesWritten'] == 2 and uploaded['bytesWritten'] > 0, uploaded)
        pg.locator('#upload-files-input').set_input_files({'name': 'manual-upload.txt', 'mimeType': 'text/plain', 'buffer': b'uploaded from picker'})
        try:
            pg.wait_for_function(
                "document.querySelector('#status')?.textContent?.startsWith('Upload complete') || document.querySelector('#status')?.textContent === 'Upload failed'",
                timeout=30000,
            )
        except Exception as error:
            picker_status = pg.locator('#status').inner_text()
            upload_logs = pg.evaluate("agent.call('logs',{source:'upload',limit:20})")
            check('IDE file picker uploads into current workspace', False, {'status': picker_status, 'error': str(error), 'uploadLogs': upload_logs})
        else:
            picker_status = pg.locator('#status').inner_text()
            if picker_status.startswith('Upload complete'):
                try:
                    # readText rejects with ENOENT while the upload is still queued;
                    # Playwright treats a rejected async predicate as a test failure
                    # instead of polling again, so treat a missing file as not-ready.
                    pg.wait_for_function("async () => { try { return (await rt.readText('manual-upload.txt')) === 'uploaded from picker'; } catch { return false; } }", timeout=10000)
                    check('IDE file picker uploads into current workspace', True)
                except Exception as error:
                    upload_logs = pg.evaluate("agent.call('logs',{source:'upload',limit:20})")
                    check('IDE file picker uploads into current workspace', False, {'status': picker_status, 'error': str(error), 'uploadLogs': upload_logs})
            else:
                upload_logs = pg.evaluate("agent.call('logs',{source:'upload',limit:20})")
                check('IDE file picker uploads into current workspace', False, {'status': picker_status, 'uploadLogs': upload_logs})
        pg.click('#run'); v = pg.frame_locator('#view iframe'); v.get_by_text('Count 0').wait_for(timeout=150000)
        pg.evaluate("""agent.call('write_file',{path:'main.js',content:"console.log('from app');document.body.append('edited');setTimeout(()=>{throw new Error('app boom')},200)"})""")
        v.get_by_text('edited').wait_for(timeout=30000); pg.wait_for_timeout(1500)
        logs = pg.evaluate("agent.call('logs',{source:'preview'})")
        check('IDE agent sees preview console and errors', any('from app' in e['text'] for e in logs) and any('app boom' in e['text'] and e['level'] == 'error' for e in logs), logs)
        run = pg.evaluate("agent.call('run',{command:'node',args:['-e','process.exit(3)']})"); check('IDE agent gets exit codes', run['exitCode'] == 3, run)
        pg.click('#dev'); pg.locator('#devpanel .dt-list').get_by_text('from app').first.wait_for(timeout=5000); check('IDE DevTools panel', True)
except Exception as e:
    failed = True; print('FAIL', str(e)[:500])
finally:
    if bs.poll() is None:
        bs.terminate()
        try: bs.wait(timeout=5)
        except subprocess.TimeoutExpired:
            bs.kill(); bs.wait(timeout=5)
    if bs.stdout: bs.stdout.close()
    # Stop each accept loop before closing its socket. server() owns a separate
    # preview HTTP server thread as well as the IDE HTTP server.
    site.shutdown(); site_thread.join(timeout=5); site.server_close()
    s.shutdown(); ide_thread.join(timeout=5); s.server_close()
    preview_server = getattr(s, 'preview_server', None)
    preview_thread = getattr(s, 'preview_thread', None)
    if preview_server:
        preview_server.shutdown()
        if preview_thread:
            preview_thread.join(timeout=5)
        preview_server.server_close()
sys.exit(bool(failed))
