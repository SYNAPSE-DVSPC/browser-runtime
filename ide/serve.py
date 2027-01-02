"""Serves the IDE with the COOP/COEP headers Vivari needs. Run scripts/setup-vivari.sh first."""
import base64, collections, http.server, io, json, os, re, secrets, threading, time, uuid, zipfile
from urllib.parse import parse_qs, urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_UPLOAD_REQUEST = 48 * 1024 * 1024
MAX_UPLOAD_FILES = 500
MAX_UPLOAD_FILE = 8 * 1024 * 1024
MAX_UPLOAD_TOTAL = 32 * 1024 * 1024
MAX_UPLOAD_JOBS = 4
MAX_QUEUED_BYTES = 64 * 1024 * 1024
IGNORED_PARTS = {'.git', 'node_modules', '.vivari'}


def resolve_preview_service_worker():
    """Find the pinned Vivari SW even when the preview copy was not staged."""
    candidates = (
        os.path.join(ROOT, '.vivari', 'sw.js'),
        os.path.join(ROOT, '.vivari', 'preview', 'sw.js'),
        os.path.join(ROOT, '.vivari', 'assets', 'sw.js'),
        os.path.join(ROOT, '.vivari', 'node_modules', '@vivari', 'core', 'dist', 'assets', 'sw.js'),
        os.path.join(ROOT, '.vivari', 'src', 'packages', 'studio', 'public', 'sw.js'),
    )
    for candidate in candidates:
        if os.path.isfile(candidate):
            return candidate
    return None


def safe_relative_path(value):
    if not isinstance(value, str) or not value or len(value) > 512 or '\x00' in value:
        raise ValueError('each upload needs a valid relative path')
    value = value.replace('\\', '/')
    if value.startswith('/') or re.match(r'^[A-Za-z]:', value):
        raise ValueError(f'absolute upload paths are not allowed: {value}')
    parts = value.split('/')
    if any(part in ('', '.', '..') for part in parts):
        raise ValueError(f'invalid upload path: {value}')
    if any(part in IGNORED_PARTS for part in parts):
        return None
    if any(len(part) > 255 for part in parts):
        raise ValueError(f'upload path segment is too long: {value}')
    return '/'.join(parts)


def expand_uploads(raw_files):
    if not isinstance(raw_files, list) or not raw_files or len(raw_files) > MAX_UPLOAD_FILES:
        raise ValueError(f'files must contain between 1 and {MAX_UPLOAD_FILES} entries')
    expanded, ignored, seen, total = [], [], set(), 0

    def add(path, data):
        nonlocal total
        safe = safe_relative_path(path)
        if safe is None:
            ignored.append(path)
            return
        if safe in seen:
            raise ValueError(f'duplicate upload path: {safe}')
        if len(data) > MAX_UPLOAD_FILE:
            raise ValueError(f'{safe} exceeds the {MAX_UPLOAD_FILE // (1024 * 1024)} MiB per-file limit')
        total += len(data)
        if total > MAX_UPLOAD_TOTAL:
            raise ValueError(f'upload exceeds the {MAX_UPLOAD_TOTAL // (1024 * 1024)} MiB total limit')
        seen.add(safe)
        expanded.append({'path': safe, 'data': data})

    for item in raw_files:
        if not isinstance(item, dict) or set(item) - {'path', 'data', 'type'} or not isinstance(item.get('path'), str) or not isinstance(item.get('data'), str):
            raise ValueError('each file must contain path and base64 data')
        path = item['path']
        if len(item['data']) > ((MAX_UPLOAD_FILE + 2) // 3) * 4 + 8:
            raise ValueError(f'{path} exceeds the per-file upload limit')
        try:
            data = base64.b64decode(item['data'], validate=True)
        except Exception as exc:
            raise ValueError(f'{path} contains invalid base64 data') from exc
        if path.lower().endswith('.zip'):
            try:
                archive = zipfile.ZipFile(io.BytesIO(data))
                members = [info for info in archive.infolist() if not info.is_dir()]
                if len(members) > MAX_UPLOAD_FILES:
                    raise ValueError('ZIP contains too many files')
                raw_members = []
                zip_total = 0
                for info in members:
                    name = info.filename
                    safe = safe_relative_path(name)
                    if safe is None:
                        ignored.append(name); continue
                    # Reject symlinks and suspicious compression ratios before extraction.
                    mode = (info.external_attr >> 16) & 0o170000
                    if mode == 0o120000:
                        raise ValueError(f'ZIP symbolic links are not allowed: {name}')
                    if info.file_size > MAX_UPLOAD_FILE or (info.compress_size == 0 and info.file_size > 0) or (info.compress_size > 0 and info.file_size / info.compress_size > 100):
                        raise ValueError(f'ZIP entry is too large or has an unsafe compression ratio: {name}')
                    zip_total += info.file_size
                    if zip_total > MAX_UPLOAD_TOTAL:
                        raise ValueError('ZIP expanded contents exceed the total upload limit')
                    raw_members.append((safe, archive.read(info)))
                roots = {path.split('/')[0] for path, _ in raw_members}
                has_root_file = any('/' not in path for path, _ in raw_members)
                strip_root = len(roots) == 1 and not has_root_file
                for member_path, member_data in raw_members:
                    if strip_root:
                        member_path = member_path.split('/', 1)[1]
                    add(member_path, member_data)
            except (zipfile.BadZipFile, RuntimeError, OSError) as exc:
                raise ValueError(f'{path} is not a valid or readable ZIP archive') from exc
        else:
            add(path, data)
        if len(expanded) > MAX_UPLOAD_FILES:
            raise ValueError(f'upload exceeds the {MAX_UPLOAD_FILES} file limit')
    if not expanded:
        raise ValueError('upload contains no usable files')
    return expanded, ignored, total


class UploadQueueFull(Exception):
    pass


class UploadBroker:
    """Bridges local HTTP uploads to the active browser-owned Vivari filesystem."""
    def __init__(self):
        self.token = secrets.token_urlsafe(32)
        self.condition = threading.Condition()
        self.jobs = collections.deque()
        self.by_id = {}

    def submit(self, project, files, mode='merge', timeout=120):
        if mode not in ('merge', 'replace'): raise ValueError('upload mode must be merge or replace')
        job = {'id': uuid.uuid4().hex, 'project': project, 'files': files, 'mode': mode, 'claimed': False,
               'done': threading.Event(), 'result': None, 'created': time.monotonic()}
        with self.condition:
            queued_bytes = sum(sum(len(f['data']) for f in current['files']) for current in self.by_id.values())
            if len(self.by_id) >= MAX_UPLOAD_JOBS or queued_bytes + sum(len(f['data']) for f in files) > MAX_QUEUED_BYTES:
                raise UploadQueueFull('upload queue is full; wait for the active project upload to finish')
            self.jobs.append(job); self.by_id[job['id']] = job; self.condition.notify_all()
        if not job['done'].wait(timeout):
            with self.condition:
                self.by_id.pop(job['id'], None)
                try: self.jobs.remove(job)
                except ValueError: pass
            raise TimeoutError('no active IDE runtime accepted the upload before the 120-second deadline')
        result = job['result'] or {'ok': False, 'error': 'upload bridge ended without a result'}
        with self.condition:
            self.by_id.pop(job['id'], None)
            try: self.jobs.remove(job)
            except ValueError: pass
        return result

    def claim(self, project, timeout=20):
        deadline = time.monotonic() + timeout
        with self.condition:
            while True:
                for job in self.jobs:
                    if job['project'] == project and not job['claimed'] and job['id'] in self.by_id:
                        job['claimed'] = True
                        return {'id': job['id'], 'mode': job['mode'], 'files': [{'path': f['path'], 'data': base64.b64encode(f['data']).decode('ascii')} for f in job['files']]}
                remaining = deadline - time.monotonic()
                if remaining <= 0: return None
                self.condition.wait(remaining)

    def complete(self, upload_id, result):
        with self.condition:
            job = self.by_id.get(upload_id)
            if not job or job['done'].is_set(): return False
            job['result'] = result
            job['done'].set(); self.condition.notify_all()
            return True


class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm'}
    def log_message(self, *a): pass

    def _json(self, status, value):
        data = json.dumps(value, separators=(',', ':')).encode()
        self.send_response(status); self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data))); self.send_header('Cache-Control', 'no-store')
        self.end_headers(); self.wfile.write(data)

    def _upload_auth(self):
        if not self.server.preview and self.headers.get('Origin'):
            expected = f"http://{self.headers.get('Host', '')}"
            if self.headers.get('Origin') != expected: return False
        supplied = self.headers.get('X-Upload-Token', '')
        return secrets.compare_digest(supplied, self.server.uploads.token)

    def _body_json(self, maximum=MAX_UPLOAD_REQUEST):
        try: size = int(self.headers.get('Content-Length', '0'))
        except ValueError: raise ValueError('invalid Content-Length')
        if size <= 0 or size > maximum: raise ValueError(f'request body must be between 1 and {maximum} bytes')
        try: return json.loads(self.rfile.read(size))
        except (json.JSONDecodeError, UnicodeDecodeError) as exc: raise ValueError('request body must be valid JSON') from exc

    def do_GET(self):
        parsed = urlsplit(self.path)
        if self.server.preview and parsed.path == '/__browser_runtime_preview__/':
            body = b'Browser Runtime preview Service Worker did not intercept this request. Reopen the preview or check Service Worker control.'
            self.send_response(503); self.send_header('Content-Type', 'text/plain; charset=utf-8'); self.send_header('Content-Length', str(len(body))); self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(body); return
        if not self.server.preview and parsed.path == '/preview-port' and self.server.preview_port:
            self.send_response(200); self.send_header('Content-Length', str(len(str(self.server.preview_port)))); self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(str(self.server.preview_port).encode()); return
        if not self.server.preview and parsed.path in ('/app-config', '/api/browser/config'):
            host_header = self.headers.get('Host', 'localhost')
            from urllib.parse import urlsplit as split_url
            hostname = split_url('//' + host_header).hostname or 'localhost'
            scheme = 'https' if self.headers.get('X-Forwarded-Proto') == 'https' else 'http'
            expected_origin = f'{scheme}://{host_header}'
            if self.headers.get('Origin') and self.headers.get('Origin') != expected_origin:
                return self._json(403, {'error': 'cross-origin local runtime configuration is not allowed'})
            ide_port = int(os.environ.get('IDE_PORT', '8080'))
            site_port = int(os.environ.get('PORT', '4173'))
            browser_port = int(os.environ.get('BROWSER_PORT', '8090'))
            if parsed.path == '/app-config':
                return self._json(200, {
                    'playgroundUrl': f'{scheme}://{hostname}:{site_port}/playground/',
                    'ideUrl': f'{scheme}://{hostname}:{ide_port}/ide/',
                    'browserUrl': f'{scheme}://{hostname}:{ide_port}/ide/browser.html',
                    'browserPort': browser_port,
                })
            token = os.environ.get('BROWSER_TOKEN', '')
            if not token:
                return self._json(503, {'error': 'Remote Browser is not configured. Start the complete local stack with npm start.'})
            return self._json(200, {'url': f'ws://{hostname}:{browser_port}', 'token': token})
        if self.server.preview and parsed.path == '/__browser-runtime-setup.html':
            return super().do_GET()
        if self.server.preview and parsed.path == '/browser-runtime-preview-sw.js':
            return super().do_GET()
        if self.server.preview and parsed.path == '/sw.js' and not resolve_preview_service_worker():
            body = (b'Vivari service worker is missing. Run scripts/setup-vivari.sh, '
                    b'or restore .vivari/sw.js from the pinned @vivari/core assets, '
                    b'then restart the IDE server.\n')
            self.send_response(503)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
            return
        if self.server.preview and re.match(r'^/preview/\d+(?:/|$)', parsed.path):
            # This path must be intercepted by Vivari's preview Service Worker.
            # Reaching this HTTP server means the browser did not establish control
            # or the bridge did not transfer its MessagePort. Return an actionable
            # diagnostic instead of SimpleHTTPServer's misleading generic 404.
            body = ('''<!doctype html><meta charset="utf-8"><title>Vivari preview bridge unavailable</title>'''
                    '''<main style="max-width:680px;margin:48px auto;padding:24px;font:14px/1.6 system-ui;color:#263238">'''
                    '''<h1>Preview bridge unavailable</h1>'''
                    '''<p>This request reached the IDE's static preview server instead of Vivari's preview Service Worker.</p>'''
                    '''<p>The preview Service Worker must control <code>__vv-bridge.html</code> and hold a live MessagePort to the IDE before this URL can work.</p>'''
                    '''<p>Check <code>/sw.js</code>, its <code>Service-Worker-Allowed: /</code> header, browser service-worker availability, and the IDE's startup status.</p>'''
                    '''<p>Restart the IDE after correcting the bridge setup. The application itself has not been requested from Vite yet.</p></main>''').encode('utf-8')
            self.send_response(503)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers(); self.wfile.write(body); return
        if not self.server.preview and parsed.path == '/api/upload/config':
            if self.headers.get('Origin') and self.headers.get('Origin') != f"http://{self.headers.get('Host', '')}":
                return self._json(403, {'error': 'cross-origin upload configuration is not allowed'})
            return self._json(200, {'token': self.server.uploads.token, 'maxFiles': MAX_UPLOAD_FILES, 'maxFileBytes': MAX_UPLOAD_FILE, 'maxTotalBytes': MAX_UPLOAD_TOTAL})
        if not self.server.preview and parsed.path == '/api/upload/next':
            if not self._upload_auth(): return self._json(403, {'error': 'upload bridge authentication failed'})
            project = parse_qs(parsed.query).get('project', [''])[0]
            if not re.fullmatch(r'[A-Za-z0-9._-]{1,80}', project): return self._json(400, {'error': 'invalid project id'})
            job = self.server.uploads.claim(project)
            if job is None:
                self.send_response(204); self.send_header('Cache-Control', 'no-store'); self.end_headers(); return
            return self._json(200, job)
        if parsed.path == '/preview-port' and not self.server.preview and self.server.preview_port:
            self.send_response(200); self.send_header('Content-Length', str(len(str(self.server.preview_port)))); self.end_headers(); self.wfile.write(str(self.server.preview_port).encode()); return
        return super().do_GET()

    def do_POST(self):
        if self.server.preview or urlsplit(self.path).path not in ('/api/upload', '/api/upload/complete'):
            self.send_error(404); return
        if not self._upload_auth(): return self._json(403, {'error': 'upload authentication failed'})
        try: payload = self._body_json()
        except ValueError as exc: return self._json(400, {'error': str(exc)})
        if urlsplit(self.path).path == '/api/upload/complete':
            if not isinstance(payload, dict) or not isinstance(payload.get('id'), str) or not isinstance(payload.get('ok'), bool):
                return self._json(400, {'error': 'completion requires id and boolean ok'})
            result = {k: payload[k] for k in ('ok', 'filesWritten', 'bytesWritten', 'removedFiles', 'overwrittenFiles', 'mode', 'error') if k in payload}
            if self.server.uploads.complete(payload['id'], result): return self._json(200, {'completed': True})
            return self._json(404, {'error': 'upload request not found or already completed'})
        if not isinstance(payload, dict) or not re.fullmatch(r'[A-Za-z0-9._-]{1,80}', str(payload.get('project', ''))):
            return self._json(400, {'error': 'project must be a valid IDE project id'})
        mode = payload.get('mode', 'merge')
        if mode not in ('merge', 'replace'):
            return self._json(400, {'error': 'mode must be merge or replace'})
        try: files, ignored, total = expand_uploads(payload.get('files'))
        except ValueError as exc: return self._json(400, {'error': str(exc)})
        try: result = self.server.uploads.submit(payload['project'], files, mode=mode)
        except UploadQueueFull as exc: return self._json(429, {'error': str(exc)})
        except TimeoutError as exc: return self._json(504, {'error': str(exc)})
        if not result.get('ok'):
            return self._json(500, {'error': result.get('error', 'runtime rejected upload'), 'filesWritten': result.get('filesWritten', 0)})
        return self._json(200, {'ok': True, 'mode': mode, 'filesWritten': result.get('filesWritten', len(files)), 'bytesWritten': result.get('bytesWritten', total), 'removedFiles': result.get('removedFiles', 0), 'overwrittenFiles': result.get('overwrittenFiles', 0), 'ignored': ignored})

    def translate_path(self, path):
        if self.server.preview:  # the preview origin serves the bridge and SW, never project files
            preview_path = urlsplit(path).path
            # Serve our fail-closed bridge instead of the upstream 1.14.2 copy.
            # The upstream page announces vv-bridge-ready after a 1.5s safety
            # timeout even when navigator.serviceWorker.controller is still null.
            # That loses the MessagePort silently and turns /preview/<port>/ into
            # this server's Python 404 page. The tracked bridge only announces
            # readiness once the service worker really controls this document.
            if preview_path == '/__vv-bridge.html':
                return os.path.join(ROOT, 'ide', 'preview-bridge.html')
            if preview_path == '/__browser-runtime-setup.html':
                return os.path.join(ROOT, 'ide', 'runtime-preview-setup.html')
            if preview_path == '/browser-runtime-preview-sw.js':
                return os.path.join(ROOT, 'ide', 'browser-runtime-preview-sw.js')
            if preview_path == '/sw.js':
                # The SW is canonically staged at .vivari/sw.js by setup-vivari.sh.
                # Serve that source directly instead of depending on a second copy
                # under .vivari/preview, which older setup runs may not have created.
                return resolve_preview_service_worker() or os.path.join(ROOT, '.vivari', 'preview', 'sw.js')
            self.directory = os.path.join(ROOT, '.vivari', 'preview')
            return super().translate_path(path)
        p = urlsplit(path).path
        public_site_pages = {
            '/': 'index.html',
            '/index.html': 'index.html',
            '/product.html': 'product.html',
            '/journey.html': 'journey.html',
            '/team.html': 'team.html',
            '/security.html': 'security.html',
            '/docs.html': 'docs.html',
            '/404.html': '404.html',
        }
        if p in public_site_pages:
            site_page = os.path.join(ROOT, 'site', public_site_pages[p])
            if os.path.isfile(site_page):
                return site_page
            if p == '/':
                playground_page = os.path.join(ROOT, 'playground', 'index.html')
                if os.path.isfile(playground_page):
                    return playground_page
        if p.startswith('/assets/'):
            asset_name = os.path.basename(p)
            if asset_name in {'site.css', 'site.js', 'favicon.svg', 'social-card.svg', 'social-card.png'}:
                site_asset = os.path.join(ROOT, 'site', 'assets', asset_name)
                if os.path.isfile(site_asset):
                    return site_asset
        vm = p.startswith(('/assets/', '/vendor/', '/vivari/')) or p == '/sw.js'
        self.directory = os.path.join(ROOT, '.vivari') if vm else ROOT
        return super().translate_path(p[7:] if p.startswith('/vivari/') else path)

    def end_headers(self):
        if self.server.preview: headers = [('Cross-Origin-Embedder-Policy', 'credentialless'), ('Cross-Origin-Resource-Policy', 'cross-origin'), ('Service-Worker-Allowed', '/')]
        else: headers = [('Cross-Origin-Opener-Policy', 'same-origin'), ('Cross-Origin-Embedder-Policy', 'require-corp'), ('Cross-Origin-Resource-Policy', 'same-origin')]
        for k, v in headers: self.send_header(k, v)
        super().end_headers()


def server(port, preview_port=None, host=None):
    """IDE on `port`; isolated previews on a separate loopback origin."""
    host = host or os.environ.get('IDE_HOST', '127.0.0.1')
    preview_port = int(preview_port if preview_port is not None else os.environ.get('IDE_PREVIEW_PORT', str(port + 1 if port else 0)))
    main = http.server.ThreadingHTTPServer((host, port), H)
    preview = http.server.ThreadingHTTPServer((host, preview_port), H)
    main.preview, preview.preview, main.preview_port = False, True, preview.server_port
    main.preview_server = preview
    # Preview requests serve files directly from the workspace (including the
    # Vivari Service Worker). Track the accept-loop thread and join active
    # request handlers on shutdown so Windows can release those files before
    # temporary workspaces are removed or the IDE restarts.
    preview.daemon_threads = False
    preview.block_on_close = True
    main.preview_thread = threading.Thread(target=preview.serve_forever, daemon=True)
    main.uploads = UploadBroker()
    if not resolve_preview_service_worker():
        print('[Vivari] WARNING: preview service worker not found. Run scripts/setup-vivari.sh before opening a project preview.', flush=True)
    else:
        print(f'[Vivari] Preview service worker: {os.path.relpath(resolve_preview_service_worker(), ROOT)}', flush=True)
    main.preview_thread.start()
    return main


if __name__ == '__main__':
    port = int(os.environ.get('IDE_PORT', '8080'))
    host = os.environ.get('IDE_HOST', '127.0.0.1')
    print(f'http://localhost:{port}/ide/'); server(port, host=host).serve_forever()
