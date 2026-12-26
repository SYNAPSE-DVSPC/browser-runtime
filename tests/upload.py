"""Integration tests for IDE workspace upload HTTP API and runtime bridge."""
import base64
import io
import json
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile

sys.path.insert(0, 'ide')
from serve import server

s = server(0)
threading.Thread(target=s.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{s.server_port}'
failed = False


def check(name, ok, detail=''):
    global failed
    if not ok:
        failed = True
    print(name, 'PASS' if ok else f'FAIL {str(detail)[:400]}', flush=True)


def request(path, token=None, payload=None, method=None):
    headers = {}
    data = None
    if token:
        headers['X-Upload-Token'] = token
    if payload is not None:
        data = json.dumps(payload).encode()
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            body = response.read()
            return response.status, json.loads(body) if body else None
    except urllib.error.HTTPError as error:
        body = error.read()
        return error.code, json.loads(body) if body else None


def fake_runtime_bridge(project, captured, stop):
    while not stop.is_set():
        try:
            status, job = request(f'/api/upload/next?project={project}', token=token)
            if status == 204:
                continue
            if status != 200:
                captured['error'] = f'bridge poll returned {status}: {job}'
                return
            files = {item['path']: base64.b64decode(item['data']) for item in job['files']}
            captured['files'] = files
            captured['mode'] = job.get('mode', 'merge')
            result = {'id': job['id'], 'ok': True, 'filesWritten': len(files), 'bytesWritten': sum(map(len, files.values())), 'removedFiles': 3 if job.get('mode') == 'replace' else 0}
            complete_status, complete = request('/api/upload/complete', token=token, payload=result)
            captured['completion'] = (complete_status, complete)
            return
        except Exception as error:
            captured['error'] = str(error)
            return


try:
    status, config = request('/api/upload/config')
    token = config['token']
    check('upload API configuration', status == 200 and len(token) >= 32, config)

    denied, body = request('/api/upload', token='wrong', payload={'project': 'react', 'files': [{'path': 'App.jsx', 'data': base64.b64encode(b'no').decode()}]})
    check('upload endpoint rejects invalid tokens', denied == 403, (denied, body))

    # An uploaded project ZIP is flattened, while generated/dependency directories are excluded.
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('sample-react/package.json', '{"scripts":{"dev":"vite"}}')
        z.writestr('sample-react/src/App.jsx', 'export default function App(){ return <h1>Uploaded</h1> }')
        z.writestr('sample-react/node_modules/react/index.js', 'ignored')
        z.writestr('sample-react/.git/config', 'ignored')
    captured, stop = {}, threading.Event()
    bridge = threading.Thread(target=fake_runtime_bridge, args=('react', captured, stop), daemon=True)
    bridge.start()
    payload = {'project': 'react', 'files': [{'path': 'sample-react.zip', 'data': base64.b64encode(archive.getvalue()).decode(), 'type': 'application/zip'}]}
    status, result = request('/api/upload', token=token, payload=payload)
    bridge.join(timeout=5)
    check('ZIP upload reaches active runtime bridge', status == 200 and result.get('ok') is True, (status, result, captured))
    check('ordinary uploads default to merge mode', captured.get('mode') == 'merge' and result.get('mode') == 'merge', (captured, result))
    received = captured.get('files', {})
    check('ZIP root folder is flattened and source files preserved', received.get('package.json') == b'{"scripts":{"dev":"vite"}}' and received.get('src/App.jsx', b'').startswith(b'export default'), received)
    check('node_modules and .git are excluded', not any('node_modules' in p or '.git' in p for p in received), received)
    check('upload completion is acknowledged', captured.get('completion', (0,))[0] == 200, captured)

    captured_replace, stop_replace = {}, threading.Event()
    bridge_replace = threading.Thread(target=fake_runtime_bridge, args=('react', captured_replace, stop_replace), daemon=True)
    bridge_replace.start()
    status, replace_result = request('/api/upload', token=token, payload={'project': 'react', 'mode': 'replace', 'files': [{'path': 'src/App.jsx', 'data': base64.b64encode(b'replaced').decode()}]})
    bridge_replace.join(timeout=5)
    check('project replacement mode is preserved through the runtime bridge', status == 200 and replace_result.get('mode') == 'replace' and captured_replace.get('mode') == 'replace' and replace_result.get('removedFiles') == 3, (status, replace_result, captured_replace))
    bad_mode, body = request('/api/upload', token=token, payload={'project': 'react', 'mode': 'delete-everything', 'files': [{'path': 'x', 'data': base64.b64encode(b'x').decode()}]})
    check('invalid project import mode is rejected', bad_mode == 400 and 'mode' in body.get('error', ''), (bad_mode, body))

    bad, body = request('/api/upload', token=token, payload={'project': 'react', 'files': [{'path': '../escape.txt', 'data': base64.b64encode(b'no').decode()}]})
    check('path traversal is rejected', bad == 400 and 'path' in body.get('error', ''), (bad, body))

    bad_project, body = request('/api/upload', token=token, payload={'project': '../other', 'files': [{'path': 'a.txt', 'data': base64.b64encode(b'x').decode()}]})
    check('project routing cannot escape its project namespace', bad_project == 400, (bad_project, body))
finally:
    s.shutdown()
    s.server_close()
    s.preview_server.shutdown()
    s.preview_server.server_close()

sys.exit(bool(failed))
