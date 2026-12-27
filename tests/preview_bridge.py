import http.client, threading, time, unittest, os, sys, tempfile
from unittest.mock import patch
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'ide'))
import serve as ide_serve
from serve import server



def stop_test_servers(main, main_thread=None):
    # Stop both origins and join their threads before temporary paths vanish.
    preview = main.preview_server
    try:
        main.shutdown()
    finally:
        main.server_close()
        preview.shutdown()
        preview.server_close()
        preview_thread = getattr(main, 'preview_thread', None)
        for thread in (main_thread, preview_thread):
            if thread is not None and thread.is_alive():
                thread.join(timeout=5)
        if preview_thread is not None and preview_thread.is_alive():
            raise AssertionError('preview server thread did not stop before workspace cleanup')


class PreviewBridgeRouteTests(unittest.TestCase):
    def test_preview_origin_serves_service_worker_from_canonical_vivari_root(self):
        with tempfile.TemporaryDirectory() as temp:
            vivari = os.path.join(temp, '.vivari')
            os.makedirs(os.path.join(vivari, 'preview'), exist_ok=True)
            expected = "// pinned Vivari preview service worker\nself.addEventListener('install', () => {});\n"
            with open(os.path.join(vivari, 'sw.js'), 'w', encoding='utf-8') as f:
                f.write(expected)
            with patch.object(ide_serve, 'ROOT', temp):
                main = server(0, preview_port=0)
                thread = threading.Thread(target=main.serve_forever, daemon=True)
                thread.start()
                try:
                    conn = http.client.HTTPConnection('127.0.0.1', main.preview_port, timeout=5)
                    conn.request('GET', '/sw.js')
                    response = conn.getresponse()
                    body = response.read().decode('utf-8')
                    self.assertEqual(response.status, 200)
                    # SimpleHTTPRequestHandler opens files in text mode on Windows,
                    # where universal newline translation may emit CRLF. Compare
                    # logical JavaScript content, not platform-specific line endings.
                    self.assertEqual(body.replace('\r\n', '\n'), expected.replace('\r\n', '\n'))
                    self.assertEqual(response.getheader('Service-Worker-Allowed'), '/')
                    self.assertIn('javascript', response.getheader('Content-Type'))
                    conn.close()
                finally:
                    stop_test_servers(main, thread)

    def test_preview_origin_explains_missing_service_worker(self):
        with tempfile.TemporaryDirectory() as temp:
            os.makedirs(os.path.join(temp, '.vivari', 'preview'), exist_ok=True)
            with patch.object(ide_serve, 'ROOT', temp):
                main = server(0, preview_port=0)
                thread = threading.Thread(target=main.serve_forever, daemon=True)
                thread.start()
                try:
                    conn = http.client.HTTPConnection('127.0.0.1', main.preview_port, timeout=5)
                    conn.request('GET', '/sw.js')
                    response = conn.getresponse()
                    body = response.read().decode('utf-8')
                    self.assertEqual(response.status, 503)
                    self.assertIn('scripts/setup-vivari.sh', body)
                    conn.close()
                finally:
                    stop_test_servers(main, thread)

    def test_preview_origin_serves_first_party_browser_runtime_setup_and_worker(self):
        main = server(0, preview_port=0)
        thread = threading.Thread(target=main.serve_forever, daemon=True)
        thread.start()
        try:
            setup = http.client.HTTPConnection('127.0.0.1', main.preview_port, timeout=5)
            setup.request('GET', '/__browser-runtime-setup.html?session=12345678-1234-1234-1234-123456789abc&parent=http%3A%2F%2Flocalhost%3A8080')
            response = setup.getresponse()
            body = response.read().decode('utf-8')
            self.assertEqual(response.status, 200)
            self.assertIn('navigator.serviceWorker.register', body)
            self.assertEqual(response.getheader('Service-Worker-Allowed'), '/')
            setup.close()

            worker = http.client.HTTPConnection('127.0.0.1', main.preview_port, timeout=5)
            worker.request('GET', '/browser-runtime-preview-sw.js')
            response = worker.getresponse()
            body = response.read().decode('utf-8')
            self.assertEqual(response.status, 200)
            self.assertIn("self.addEventListener('fetch'", body)
            self.assertEqual(response.getheader('Service-Worker-Allowed'), '/')
            self.assertIn('javascript', response.getheader('Content-Type'))
            worker.close()
        finally:
            stop_test_servers(main, thread)

    def test_preview_origin_serves_fail_closed_bridge(self):
        main = server(0, preview_port=0)
        thread = threading.Thread(target=main.serve_forever, daemon=True)
        thread.start()
        try:
            conn = http.client.HTTPConnection('127.0.0.1', main.preview_port, timeout=5)
            conn.request('GET', '/__vv-bridge.html?ide=http%3A%2F%2Flocalhost%3A8080&sw=%2Fsw.js')
            response = conn.getresponse()
            body = response.read().decode('utf-8')
            self.assertEqual(response.status, 200)
            self.assertIn('waitForController', body)
            self.assertIn('vv-bridge-error', body)
            self.assertIn('vv-bridge-ready', body)
            self.assertIn('12 seconds', body)
            conn.close()
            fallback = http.client.HTTPConnection('127.0.0.1', main.preview_port, timeout=5)
            fallback.request('GET', '/preview/5173/')
            missed = fallback.getresponse()
            diagnostic = missed.read().decode('utf-8')
            self.assertEqual(missed.status, 503)
            self.assertIn('Preview bridge unavailable', diagnostic)
            self.assertIn('Service Worker', diagnostic)
            fallback.close()
        finally:
            stop_test_servers(main, thread)

if __name__ == '__main__':
    unittest.main()
