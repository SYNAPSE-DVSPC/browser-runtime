#!/usr/bin/env python3
"""Serve the Browser Runtime public site and a separately-origin preview host.

This is a local development server. It deliberately exposes only public site,
playground, built browser bundle, public docs and Monaco's browser assets.
A public deployment must provide its own trusted, authenticated runtime/preview
service and per-deployment origin policy.
"""
import http.server
import json
import os
import threading
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
HOST = os.environ.get('HOST', '127.0.0.1')
PORT = int(os.environ.get('PORT', '4173'))
PREVIEW_PORT = int(os.environ.get('PREVIEW_PORT', str(PORT + 1)))
IDE_PORT = int(os.environ.get('IDE_PORT', '8080'))
BROWSER_PORT = int(os.environ.get('BROWSER_PORT', '8090'))


def safe_join(base: Path, relative: str) -> str:
    decoded = unquote(relative).replace('\\', '/')
    parts = decoded.split('/')
    if any(part in ('', '.', '..') for part in parts) or any(part.startswith('.') for part in parts):
        return str(ROOT / '___route_not_found___')
    candidate = (base / Path(*parts)).resolve()
    try:
        if os.path.commonpath((str(base.resolve()), str(candidate))) != str(base.resolve()):
            return str(ROOT / '___route_not_found___')
    except ValueError:
        return str(ROOT / '___route_not_found___')
    return str(candidate)


class NoDirectoryListing:
    def list_directory(self, path):
        self.send_error(404, 'Directory listing is disabled')
        return None


class SiteHandler(NoDirectoryListing, http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass

    def translate_path(self, path):
        route = unquote(urlsplit(path).path)
        if route == '/ide/monaco-worker-bootstrap.js':
            return str(ROOT / 'ide' / 'monaco-worker-bootstrap.js')
        if route in ('', '/'):
            site_index = ROOT / 'site' / 'index.html'
            # The npm tarball intentionally omits the public marketing site. In
            # that distribution, keep the local product launcher useful by
            # opening the packaged Playground at the root URL.
            return str(site_index if site_index.is_file() else ROOT / 'playground' / 'index.html')
        site_pages = {
            '/product.html': 'product.html',
            '/journey.html': 'journey.html',
            '/team.html': 'team.html',
            '/security.html': 'security.html',
            '/docs.html': 'docs.html',
            '/404.html': '404.html',
        }
        if route in site_pages:
            return safe_join(ROOT / 'site', site_pages[route])
        if route in ('/playground', '/playground/'):
            return str(ROOT / 'playground' / 'index.html')
        if route in ('/workspace', '/workspace/'):
            return str(ROOT / 'build' / 'site' / 'workspace' / 'index.html')
        allowed = (
            ('/assets/', ROOT / 'site' / 'assets'),
            ('/playground/', ROOT / 'playground'),
            ('/workspace/assets/', ROOT / 'build' / 'site' / 'workspace' / 'assets'),
            ('/docs/public/', ROOT / 'docs' / 'public'),
            ('/dist/', ROOT / 'dist'),
            ('/node_modules/monaco-editor/min/', ROOT / 'node_modules' / 'monaco-editor' / 'min'),
        )
        for prefix, base in allowed:
            if route.startswith(prefix):
                return safe_join(base, route[len(prefix):])
        if route == '/README.md':
            return str(ROOT / 'README.md')
        return str(ROOT / '___route_not_found___')

    def end_headers(self):
        route = urlsplit(self.path).path
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'strict-origin-when-cross-origin')
        connect_sources = "'self' https://registry.npmjs.org" if route in ('/playground', '/playground/', '/workspace', '/workspace/') else "'self'"
        if route in ('/workspace', '/workspace/'):
            csp = f"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src {connect_sources}; worker-src 'self' blob:; frame-src 'self'"
        else:
            csp = f"default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src {connect_sources}; worker-src 'self' blob: data:; frame-src http://localhost:* http://127.0.0.1:*"
        self.send_header('Content-Security-Policy', csp)
        if route == '/' or route.endswith('.html'):
            self.send_header('Cache-Control', 'no-cache')
        elif route.startswith(('/assets/', '/workspace/assets/')):
            self.send_header('Cache-Control', 'public, max-age=3600')
        else:
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        route = unquote(urlsplit(self.path).path)
        if route == '/app-config':
            host_header = self.headers.get('Host', 'localhost')
            from urllib.parse import urlsplit as split_url
            hostname = split_url('//' + host_header).hostname or 'localhost'
            scheme = 'https' if self.headers.get('X-Forwarded-Proto') == 'https' else 'http'
            payload = {
                'playgroundUrl': f'{scheme}://{hostname}:{PORT}/playground/',
                'ideUrl': f'{scheme}://{hostname}:{IDE_PORT}/ide/',
                'browserUrl': f'{scheme}://{hostname}:{IDE_PORT}/ide/browser.html',
                'browserPort': BROWSER_PORT,
            }
            body = json.dumps(payload).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body))); self.send_header('Cache-Control', 'no-store')
            self.end_headers(); self.wfile.write(body); return
        if route == '/preview-port':
            body = str(self.server.preview_port).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            super().end_headers()
            self.wfile.write(body)
            return
        public_pages = ('/', '/product.html', '/journey.html', '/team.html', '/security.html', '/docs.html', '/404.html')
        allowed = route in (*public_pages, '/playground', '/playground/', '/workspace', '/workspace/', '/README.md', '/ide/monaco-worker-bootstrap.js') or route.startswith(('/assets/', '/playground/', '/workspace/assets/', '/docs/public/', '/dist/', '/node_modules/monaco-editor/min/'))
        if not allowed:
            self.send_error(404, 'Not found')
            return
        super().do_GET()


class PreviewHandler(NoDirectoryListing, http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.wasm': 'application/wasm'}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass

    def translate_path(self, path):
        route = unquote(urlsplit(path).path)
        if route == '/__browser-runtime-setup.html':
            return str(ROOT / 'ide' / 'runtime-preview-setup.html')
        if route == '/browser-runtime-preview-sw.js':
            return str(ROOT / 'ide' / 'browser-runtime-preview-sw.js')
        return str(ROOT / 'ide' / 'preview-not-controlled.txt')

    def end_headers(self):
        route = urlsplit(self.path).path
        self.send_header('Service-Worker-Allowed', '/')
        self.send_header('Cross-Origin-Embedder-Policy', 'credentialless')
        self.send_header('Cross-Origin-Resource-Policy', 'cross-origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if route == '/__browser-runtime-setup.html':
            parent_origins = ' '.join(
                f'http://{hostname}:{parent_port}'
                for parent_port in (PORT, IDE_PORT)
                for hostname in ('localhost', '127.0.0.1')
            )
            self.send_header('Content-Security-Policy', f"default-src 'none'; script-src 'sha256-wdh0bDpDtFzY7yEEr8olbXp6Y2uLe3SjpJut4knjrRc='; worker-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self' {parent_origins}")
        else:
            self.send_header('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'")
        if route in ['/__browser-runtime-setup.html', '/browser-runtime-preview-sw.js']:
            self.send_header('Cache-Control', 'no-store')
        else:
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        route = unquote(urlsplit(self.path).path)
        if route.startswith('/__browser_runtime_preview__/'):
            body = b'Browser Runtime preview Service Worker did not intercept this request. Reopen the playground and verify that the preview origin is controlled.'
            self.send_response(503)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if route not in ('/__browser-runtime-setup.html', '/browser-runtime-preview-sw.js'):
            self.send_error(404, 'Not found')
            return
        super().do_GET()

    def do_HEAD(self):
        route = unquote(urlsplit(self.path).path)
        if route not in ('/__browser-runtime-setup.html', '/browser-runtime-preview-sw.js'):
            self.send_error(404, 'Not found')
            return
        super().do_HEAD()


site = http.server.ThreadingHTTPServer((HOST, PORT), SiteHandler)
preview = http.server.ThreadingHTTPServer((HOST, PREVIEW_PORT), PreviewHandler)
site.preview_port = preview.server_port
threading.Thread(target=preview.serve_forever, daemon=True).start()
print(f'Browser Runtime public site: http://localhost:{PORT}/', flush=True)
print(f'First-party playground:     http://localhost:{PORT}/playground/', flush=True)
print(f'Isolated preview origin:    http://localhost:{PREVIEW_PORT}/', flush=True)
print('Local development only · allowlisted static files · not a multi-tenant service.', flush=True)
try:
    site.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    site.shutdown()
    preview.shutdown()
    site.server_close()
    preview.server_close()
