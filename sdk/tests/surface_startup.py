#!/usr/bin/env python3
"""End-to-end HTTP checks for IDE surface configuration and Browser handoff."""
import json
import os
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]

def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]

class SurfaceStartupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ide_port, cls.preview_port, cls.browser_port = free_port(), free_port(), free_port()
        cls.token = 'surface-startup-test-token'
        env = {**os.environ, 'IDE_HOST': '127.0.0.1', 'IDE_PORT': str(cls.ide_port),
               'IDE_PREVIEW_PORT': str(cls.preview_port), 'PORT': '4173',
               'BROWSER_PORT': str(cls.browser_port), 'BROWSER_TOKEN': cls.token}
        cls.process = subprocess.Popen([sys.executable, 'ide/serve.py'], cwd=ROOT, env=env,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        cls.origin = f'http://127.0.0.1:{cls.ide_port}'
        cls.preview_origin = f'http://127.0.0.1:{cls.preview_port}'
        deadline = time.time() + 8
        while time.time() < deadline:
            if cls.process.poll() is not None:
                raise RuntimeError(f'IDE server exited: {cls.process.stderr.read()}')
            try:
                with urlopen(cls.origin + '/app-config', timeout=0.5) as response:
                    if response.status == 200:
                        return
            except Exception:
                time.sleep(0.1)
        cls.process.terminate()
        raise RuntimeError('IDE server did not become ready')

    @classmethod
    def tearDownClass(cls):
        cls.process.terminate()
        try:
            cls.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            cls.process.kill(); cls.process.wait(timeout=3)

    def get_json(self, path, origin=None):
        with urlopen(self.origin + path if origin is None else origin, timeout=3) as response:
            self.assertIn('application/json', response.headers.get('Content-Type', ''))
            return response.status, json.loads(response.read())

    def test_surface_urls_are_consistent(self):
        _, config = self.get_json('/app-config')
        self.assertTrue(config['playgroundUrl'].endswith(':4173/playground/'))
        self.assertTrue(config['ideUrl'].endswith(f':{self.ide_port}/ide/'))
        self.assertTrue(config['browserUrl'].endswith(f':{self.ide_port}/ide/browser.html'))

    def test_browser_token_is_delivered_only_from_same_origin(self):
        _, config = self.get_json('/api/browser/config')
        self.assertEqual(config['url'], f'ws://127.0.0.1:{self.browser_port}')
        self.assertEqual(config['token'], self.token)
        request = Request(self.origin + '/api/browser/config', headers={'Origin': 'http://evil.example'})
        with self.assertRaises(HTTPError) as caught:
            urlopen(request, timeout=3)
        self.assertEqual(caught.exception.code, 403)

    def test_first_party_preview_bridge_assets_are_served_from_the_preview_origin(self):
        session = '12345678-1234-1234-1234-123456789abc'
        parent = self.origin
        setup_url = f'{self.preview_origin}/__browser-runtime-setup.html?session={session}&parent=' + quote(parent, safe='')
        with urlopen(setup_url, timeout=3) as response:
            setup = response.read()
            self.assertEqual(response.status, 200)
            self.assertIn(b'navigator.serviceWorker.register', setup)
            self.assertIn(b'parentUrl.origin === parentOrigin', setup)
            self.assertNotIn(b"['8080', '4173']", setup)
            self.assertEqual(response.headers.get('Service-Worker-Allowed'), '/')
        with urlopen(self.preview_origin + '/browser-runtime-preview-sw.js', timeout=3) as response:
            worker = response.read()
            self.assertEqual(response.status, 200)
            self.assertIn(b"self.addEventListener('fetch'", worker)
            self.assertEqual(response.headers.get('Service-Worker-Allowed'), '/')
            self.assertIn('javascript', response.headers.get('Content-Type', ''))

    def test_browser_page_and_worker_bootstrap_are_served(self):
        with urlopen(self.origin + '/ide/browser.html', timeout=3) as response:
            page = response.read()
        self.assertIn(b'/api/browser/config', page)
        self.assertIn(b'Playground', page)
        self.assertIn(b'browser-loading', page)
        self.assertIn(b'.rb-tabs', page)
        self.assertIn(b'.mb-bar', page)
        with urlopen(self.origin + '/ide/monaco-worker-bootstrap.js', timeout=3) as response:
            worker = response.read()
        self.assertIn(b'importScripts', worker)

if __name__ == '__main__':
    unittest.main(verbosity=2)
