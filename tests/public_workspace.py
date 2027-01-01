#!/usr/bin/env python3
"""Deployment and public-file-boundary tests for the static workspace build."""
import os
import socket
import subprocess
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


class PublicWorkspaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (ROOT / 'build' / 'site' / 'workspace' / 'index.html').is_file():
            raise RuntimeError('build/site is missing; run npm run build:site first')
        cls.port = free_port()
        env = {**os.environ, 'HOST': '127.0.0.1', 'PORT': str(cls.port)}
        cls.process = subprocess.Popen(
            ['node', 'scripts/serve-production.mjs'], cwd=ROOT, env=env,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        cls.origin = f'http://127.0.0.1:{cls.port}'
        deadline = time.time() + 8
        while time.time() < deadline:
            if cls.process.poll() is not None:
                raise RuntimeError(f'production server exited: {cls.process.stderr.read()}')
            try:
                with urlopen(cls.origin + '/', timeout=0.5) as response:
                    if response.status == 200:
                        return
            except Exception:
                time.sleep(0.1)
        cls.process.terminate()
        raise RuntimeError('production server did not become ready')

    @classmethod
    def tearDownClass(cls):
        cls.process.terminate()
        try:
            cls.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            cls.process.kill()
            cls.process.wait(timeout=3)

    def fetch(self, path):
        with urlopen(self.origin + path, timeout=4) as response:
            return response.status, response.read(), response.headers

    def assert_not_public(self, path):
        with self.assertRaises(HTTPError) as caught:
            urlopen(self.origin + path, timeout=3)
        self.assertEqual(caught.exception.code, 404, path)

    def test_workspace_and_required_bundled_assets_are_served(self):
        expected = {
            '/workspace/': b'Workspace',
            '/workspace/assets/workspace.js': b'Browser Runtime terminal',
            '/workspace/assets/workspace.css': b'--bg:#0d1512',
            '/workspace/assets/workspace.css': b'--bg:#0d1512',
            '/workspace/assets/xterm.css': b'.xterm',
            '/workspace/assets/third-party-licenses.txt': b'Microsoft Corporation',
            '/workspace/assets/monaco-worker-bootstrap.js': b'workerMain.js',
            '/workspace/assets/vs/loader.js': b'require',
            '/assets/site.css': b'--ink',
            '/docs/public/PUBLIC-WORKSPACE.md': b'Vercel',
        }
        for path, marker in expected.items():
            with self.subTest(path=path):
                status, body, _ = self.fetch(path)
                self.assertEqual(status, 200)
                self.assertIn(marker, body)
        _, css, _ = self.fetch('/workspace/assets/workspace.css')
        self.assertIn(b'app-shell{height:calc(100% - 58px - env(safe-area-inset-bottom))', css)

    def test_workspace_security_headers_allow_the_runtime_but_not_arbitrary_hosts(self):
        _, _, headers = self.fetch('/workspace/')
        csp = headers.get('Content-Security-Policy', '')
        self.assertIn("'unsafe-eval'", csp)  # Monaco AMD loader
        self.assertIn('https://registry.npmjs.org', csp)  # package installs
        self.assertIn("worker-src 'self' blob:", csp)
        self.assertIn("frame-ancestors 'none'", csp)
        self.assertEqual(headers.get('X-Content-Type-Options'), 'nosniff')
        self.assertIn('max-age=31536000', headers.get('Strict-Transport-Security', ''))

    def test_source_and_build_metadata_are_not_exposed(self):
        for path in (
            '/workspace/src/main.js',
            '/workspace/package.json',
            '/workspace/package-lock.json',
            '/workspace/node_modules/@gc_synapse/browser-runtime/package.json',
            '/workspace/assets/workspace.js.map',
            '/src/index.ts',
            '/package.json',
            '/scripts/build-site.mjs',
            '/docs/HANDOFF.md',
            '/.git/config',
        ):
            with self.subTest(path=path):
                self.assert_not_public(path)

    def test_workspace_route_redirect_and_method_boundary(self):
        with urlopen(self.origin + '/workspace', timeout=3) as response:
            self.assertEqual(response.url, self.origin + '/workspace/')
        import urllib.request
        request = urllib.request.Request(self.origin + '/workspace/', method='POST')
        with self.assertRaises(HTTPError) as caught:
            urlopen(request, timeout=3)
        self.assertEqual(caught.exception.code, 405)


if __name__ == '__main__':
    unittest.main(verbosity=2)
