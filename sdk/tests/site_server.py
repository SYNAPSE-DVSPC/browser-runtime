#!/usr/bin/env python3
"""Smoke and exposure-boundary tests for the local product site server."""
import http.client
import json
import os
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def free_port_pair():
    sockets = []
    try:
        for _ in range(2):
            sock = socket.socket()
            sock.bind(('127.0.0.1', 0))
            sockets.append(sock)
        ports = [sock.getsockname()[1] for sock in sockets]
        if ports[0] == ports[1]:
            raise RuntimeError('port collision')
        return ports
    finally:
        for sock in sockets:
            sock.close()


class SiteServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.site_port, cls.preview_port = free_port_pair()
        env = {**os.environ, 'HOST': '127.0.0.1', 'PORT': str(cls.site_port), 'PREVIEW_PORT': str(cls.preview_port), 'IDE_PORT': '8080'}
        cls.process = subprocess.Popen(
            [sys.executable, 'scripts/serve-site.py'], cwd=ROOT, env=env,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        deadline = time.time() + 8
        while time.time() < deadline:
            if cls.process.poll() is not None:
                raise RuntimeError(f'site server exited: {cls.process.stderr.read()}')
            try:
                with urlopen(f'http://127.0.0.1:{cls.site_port}/', timeout=0.5) as response:
                    if response.status == 200:
                        return
            except Exception:
                time.sleep(0.1)
        cls.process.terminate()
        raise RuntimeError('site server did not become ready')

    @classmethod
    def tearDownClass(cls):
        cls.process.terminate()
        try:
            cls.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            cls.process.kill()
            cls.process.wait(timeout=3)

    def fetch(self, origin, path):
        with urlopen(f'{origin}{path}', timeout=3) as response:
            return response.status, response.read(), response.headers

    def assert_not_exposed(self, origin, path):
        with self.assertRaises(HTTPError) as caught:
            urlopen(f'{origin}{path}', timeout=3)
        self.assertEqual(caught.exception.code, 404, path)

    def test_public_product_pages_and_assets(self):
        origin = f'http://127.0.0.1:{self.site_port}'
        pages = {
            '/': b'Build where the browser already is',
            '/site/product.html': b'Project understanding meets browser-native execution',
            '/site/journey.html': b'What we\'re trying to prove',
            '/site/team.html': b'GC',
            '/site/security.html': b'Security',
            '/site/docs.html': b'Developer documentation',
            '/playground/': b'Browser Runtime Playground',
            '/site/assets/favicon.svg': b'<svg',
            '/site/assets/social-card.svg': b'<svg',
            '/docs/public/OVERVIEW.md': b'What we are building',
            '/docs/public/CONTRIBUTING.md': b'Contributing to Browser Runtime',
        }
        for path, expected in pages.items():
            with self.subTest(path=path):
                status, body, _ = self.fetch(origin, path)
                self.assertEqual(status, 200)
                self.assertIn(expected, body)

    def test_app_navigation_config_and_same_origin_monaco_worker(self):
        origin = f'http://127.0.0.1:{self.site_port}'
        _, config_body, _ = self.fetch(origin, '/app-config')
        config = json.loads(config_body)
        self.assertTrue(config['playgroundUrl'].endswith(f':{self.site_port}/playground/'))
        self.assertTrue(config['ideUrl'].endswith(':8080/ide/'))
        self.assertTrue(config['browserUrl'].endswith(':8080/ide/browser.html'))
        _, worker, headers = self.fetch(origin, '/ide/monaco-worker-bootstrap.js')
        self.assertIn(b"self.location.origin", worker)
        self.assertIn(b"importScripts", worker)
        self.assertNotIn(b"data:text/javascript", worker)
        self.assertEqual(headers.get('X-Content-Type-Options'), 'nosniff')

    def test_public_origin_does_not_expose_source_or_private_files(self):
        origin = f'http://127.0.0.1:{self.site_port}'
        for path in ('/src/index.ts', '/package.json', '/.git/config', '/docs/HANDOFF.md', '/node_modules/', '/server/browser-server.mjs'):
            with self.subTest(path=path):
                self.assert_not_exposed(origin, path)

    def test_isolated_preview_setup_and_service_worker_are_allowlisted(self):
        origin = f'http://127.0.0.1:{self.preview_port}'
        _, setup, headers = self.fetch(origin, '/__browser-runtime-setup.html')
        self.assertIn(b'Browser Runtime preview bridge', setup)
        csp = headers.get('Content-Security-Policy', '')
        self.assertIn("script-src 'sha256-", csp)
        self.assertIn("worker-src 'self'", csp)
        self.assertIn(f'http://localhost:{self.site_port}', csp)
        self.assertIn('http://localhost:8080', csp)
        import re, hashlib, base64
        inline = re.search(rb'<script>(.*?)</script>', setup, re.S)
        self.assertIsNotNone(inline)
        digest = base64.b64encode(hashlib.sha256(inline.group(1)).digest()).decode()
        self.assertIn(f"sha256-{digest}", csp)
        _, worker, headers = self.fetch(origin, '/browser-runtime-preview-sw.js')
        self.assertIn(b'__browser_runtime_preview__', worker)
        self.assertEqual(headers.get('Service-Worker-Allowed'), '/')
        self.assertIn("script-src 'self'", headers.get('Content-Security-Policy', ''))

    def test_preview_origin_never_falls_back_to_serving_project_files(self):
        origin = f'http://127.0.0.1:{self.preview_port}'
        for path in ('/README.md', '/package.json', '/src/index.ts', '/node_modules/monaco-editor/min/vs/loader.js'):
            with self.subTest(path=path):
                self.assert_not_exposed(origin, path)
        with self.assertRaises(HTTPError) as caught:
            urlopen(origin + '/__browser_runtime_preview__/01234567-89ab-cdef-0123-456789abcdef/5173/', timeout=3)
        self.assertEqual(caught.exception.code, 503)


if __name__ == '__main__':
    unittest.main(verbosity=2)
