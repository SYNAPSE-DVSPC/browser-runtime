#!/usr/bin/env python3
"""Real Chromium coverage for 0.6.1 preview-hook startup and request-stream regressions."""
import http.server
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        if self.path == '/dist/browser.js':
            body = (ROOT / 'dist' / 'browser.js').read_bytes()
            content_type = 'text/javascript; charset=utf-8'
        elif self.path == '/':
            body = b'<!doctype html><title>Browser Runtime regression harness</title>'
            content_type = 'text/html; charset=utf-8'
        else:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)


def main():
    server = http.server.ThreadingHTTPServer(('0.0.0.0', 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f'http://127.0.0.1:{server.server_port}/'
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            page = browser.new_page()
            page.goto(url, wait_until='domcontentloaded')

            hook_result = page.evaluate(r"""async () => {
              const sdk = await import('/dist/browser.js');
              const parentOrigin = window.location.origin;
              if (parentOrigin === 'null') throw new Error('regression harness must run on an HTTP(S) origin');
              const hook = sdk.previewHookForParent(parentOrigin);
              const session = 'trusted-session-061';
              const handshake = { type: 'browser-runtime-diagnostics-handshake', version: 1, session };
              window.__hookMessages = [];
              const frame = document.createElement('iframe');
              frame.name = 'brTarget';
              window.addEventListener('message', event => {
                if (event.source === frame.contentWindow && event.data?.type === 'browser-runtime-diagnostic') {
                  window.__hookMessages.push(event.data);
                }
              });
              frame.srcdoc = '<!doctype html>' + hook + '<script>' +
                "console.log('startup log marker');" +
                "console.log('json credential', '{\\\"password\\\":\\\"json-secret-061\\\"}');" +
                "console.log('object credential', { apiKey: 'object-secret-061', nested: [{ RefreshToken: 'nested-secret-061' }] });" +
                "console.log('Authorization: Basic YmFzaWMtc2VjcmV0LTA2MQ==');" +
                "console.log('Authorization: CustomScheme browser-custom-auth-secret');" +
                "const loggedError = new Error('diagnostic error object');" +
                "loggedError.apiKey = 'browser-error-api-key-secret';" +
                "console.error(loggedError);" +
                "throw new Error('startup thrown marker');" +
                '<\/script>';
              await new Promise(resolve => { frame.addEventListener('load', resolve, { once: true }); document.body.append(frame); });
              await new Promise(resolve => setTimeout(resolve, 250));

              // Malformed, self-sent and sibling-frame handshakes must not flush the queue.
              frame.contentWindow.postMessage({ ...handshake, session: 'short' }, parentOrigin);
              frame.contentWindow.eval('window.postMessage(' + JSON.stringify(handshake) + ', "*")');
              const sibling = document.createElement('iframe');
              sibling.name = 'brSibling';
              sibling.srcdoc = '<script>parent.frames["brTarget"].postMessage(' + JSON.stringify(handshake) + ', "*");<\/script>';
              await new Promise(resolve => { sibling.addEventListener('load', resolve, { once: true }); document.body.append(sibling); });
              await new Promise(resolve => setTimeout(resolve, 150));
              const before = {
                connected: frame.contentWindow.__browserRuntimeDiagnostics.connected,
                pending: frame.contentWindow.__browserRuntimeDiagnostics.pending,
                relayed: window.__hookMessages.length
              };

              // Only the actual parent on the allow-listed origin can flush startup events.
              frame.contentWindow.postMessage(handshake, parentOrigin);
              await new Promise(resolve => setTimeout(resolve, 250));
              frame.contentWindow.eval("console.log('post handshake log marker')");
              await new Promise(resolve => setTimeout(resolve, 150));
              const messages = window.__hookMessages;
              const serialized = JSON.stringify(messages);
              const messageText = messages.map(item => item.message + ' ' + JSON.stringify(item.details ?? {})).join('\\n');
              function messageTextFor(item) { return item.message + ' ' + JSON.stringify(item.details ?? {}); }
              return {
                before,
                connected: frame.contentWindow.__browserRuntimeDiagnostics.connected,
                messages,
                containsStartupLog: messageText.includes('startup log marker'),
                containsStartupError: messageText.includes('startup thrown marker'),
                containsLaterLog: messageText.includes('post handshake log marker'),
                startupOrder: messages.findIndex(item => messageTextFor(item).includes('startup log marker')) < messages.findIndex(item => messageTextFor(item).includes('startup thrown marker')),
                leakedSecret: ['json-secret-061', 'object-secret-061', 'nested-secret-061',
                  'YmFzaWMtc2VjcmV0LTA2MQ==', 'browser-custom-auth-secret', 'browser-error-api-key-secret']
                  .some(secret => serialized.includes(secret))
              };
            }""")

            assert hook_result['before']['connected'] is False, hook_result
            assert hook_result['before']['pending'] >= 3, hook_result
            assert hook_result['before']['relayed'] == 0, hook_result
            assert hook_result['connected'] is True, hook_result
            assert hook_result['containsStartupLog'], hook_result
            assert hook_result['containsStartupError'], hook_result
            assert hook_result['containsLaterLog'], hook_result
            assert hook_result['startupOrder'], hook_result
            assert not hook_result['leakedSecret'], hook_result
            print('Chromium previewHook startup queue, strict origin/source checks and pre-relay redaction PASS', flush=True)

            stream_result = page.evaluate(r"""async () => {
              const { BrowserRuntime } = await import('/dist/browser.js');
              const runtime = await BrowserRuntime.create({ timeoutMs: 10000 });
              runtime.fs.writeFile('/workspace/server.js', [
                "const http = require('http');",
                "http.createServer(async (req, res) => {",
                "  const chunks = [];",
                "  for await (const chunk of req) chunks.push(chunk.toString('utf8'));",
                "  res.end(JSON.stringify({ chunks, body: chunks.join('') }));",
                "}).listen(3417);"
              ].join('\n'));
              const process = runtime.exec('node', ['server.js'], { timeoutMs: 30000 });
              try {
                const readiness = await Promise.race([
                  runtime.waitForPort(3417, 30000).then(() => ({ ready: true }), error => ({ ready: false, error: error.message })),
                  process.wait().then(result => ({ ready: false, process: result }))
                ]);
                if (!readiness.ready) throw new Error('WorkerJsEngine server did not become ready: ' + JSON.stringify({ readiness, status: process.status, stdout: process.stdout.text, stderr: process.stderr.text }));
                async function* multiChunkBody() {
                  yield 'first-';
                  await Promise.resolve();
                  yield new TextEncoder().encode('second');
                  yield '-third';
                }
                const streamed = await runtime.request(3417, '/', { method: 'POST', body: multiChunkBody() });
                const empty = await runtime.request(3417, '/', { method: 'POST', body: '' });
                const json = await runtime.request(3417, '/', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: '{"ok":true}'
                });
                return {
                  streamed: JSON.parse(streamed.body),
                  empty: JSON.parse(empty.body),
                  json: JSON.parse(json.body)
                };
              } finally {
                process.kill();
                await runtime.dispose();
              }
            }""")
            assert stream_result['streamed'] == {
                'chunks': ['first-', 'second', '-third'],
                'body': 'first-second-third',
            }, stream_result
            assert stream_result['empty'] == {'chunks': [], 'body': ''}, stream_result
            assert stream_result['json'] == {'chunks': ['{"ok":true}'], 'body': '{"ok":true}'}, stream_result
            print('Chromium WorkerJsEngine async request-body iteration, multiple chunks and empty/JSON bodies PASS', flush=True)

            browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()