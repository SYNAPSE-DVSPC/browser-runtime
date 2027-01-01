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
            '/product.html': b'Project understanding meets browser-native execution',
            '/journey.html': b'What we\'re trying to prove',
            '/team.html': b'GC',
            '/security.html': b'Security',
            '/docs.html': b'Developer documentation',
            '/playground/': b'Browser Runtime Playground',
            '/workspace/': b'Workspace',
            '/workspace/assets/workspace.js': b'Browser Runtime terminal',
            '/workspace/assets/vs/loader.js': b'require',
            '/assets/favicon.svg': b'<svg',
            '/assets/social-card.svg': b'<svg',
            '/docs/public/OVERVIEW.md': b'What we are building',
            '/docs/public/CONTRIBUTING.md': b'Contributing to Browser Runtime',
        }
        for path, expected in pages.items():
            with self.subTest(path=path):
                status, body, _ = self.fetch(origin, path)
                self.assertEqual(status, 200)
                self.assertIn(expected, body)

    def test_node_and_python_playwright_versions_are_pinned_together(self):
        package = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))
        lock = json.loads((ROOT / 'package-lock.json').read_text(encoding='utf-8'))
        requirements = (ROOT / 'requirements-test.txt').read_text(encoding='utf-8').splitlines()
        python_pin = next(line.split('==', 1)[1] for line in requirements if line.startswith('playwright=='))
        self.assertEqual(package['optionalDependencies']['playwright'], python_pin)
        self.assertEqual(lock['packages']['']['optionalDependencies']['playwright'], python_pin)
        self.assertEqual(lock['packages']['node_modules/playwright']['version'], python_pin)
        self.assertEqual(lock['packages']['node_modules/playwright-core']['version'], python_pin)

    def test_devtools_harness_uses_an_ephemeral_remote_browser_endpoint(self):
        harness = (ROOT / 'tests' / 'devtools.py').read_text(encoding='utf-8')
        self.assertIn("'BROWSER_PORT': '0'", harness)
        self.assertIn("'BROWSER_ALLOW_PRIVATE': '1'", harness)
        self.assertIn("connectAgent(process.argv[2], 't')", harness)
        self.assertIn("['node', '-e', AGENT, url, browser_ws]", harness)
        self.assertIn("return process, f'ws://127.0.0.1:{port}'", harness)
        self.assertNotIn('ws://localhost:8090', harness)

    def test_devtools_file_picker_waits_for_upload_completion_and_reports_errors(self):
        harness = (ROOT / 'tests' / 'devtools.py').read_text(encoding='utf-8')
        self.assertIn("startsWith('Upload complete')", harness)
        self.assertIn("textContent === 'Upload failed'", harness)
        self.assertIn("agent.call('logs',{source:'upload',limit:20})", harness)
        self.assertIn("rt.readText('manual-upload.txt')", harness)

    def test_remote_browser_harness_parses_the_published_websocket_endpoint(self):
        harness = (ROOT / 'tests' / 'remote_browser.py').read_text(encoding='utf-8')
        self.assertIn("Remote Browser service listening on 127\\.0\\.0\\.1:(\\d+)", harness)
        self.assertIn("return p, f'ws://127.0.0.1:{port}'", harness)
        self.assertNotIn('p.stdout.readline().split()[0]', harness)
        self.assertIn('startup.get(timeout=45)', harness)
        self.assertIn('stderr=subprocess.STDOUT', harness)

    def test_remote_browser_harness_validates_startup_port_and_cleans_up(self):
        harness = (ROOT / 'tests' / 'remote_browser.py').read_text(encoding='utf-8')
        self.assertIn('if not 1 <= port <= 65535:', harness)
        self.assertIn('site.server_close()', harness)
        self.assertIn('process.wait(timeout=5)', harness)

    def test_python_server_checks_remote_browser_startup_before_testing_the_web_button(self):
        harness = (ROOT / 'tests' / 'python_server.py').read_text(encoding='utf-8')
        self.assertIn("browser_startup.startswith('Remote Browser service listening on ')", harness)
        self.assertIn('Remote Browser service did not report readiness within 45 seconds', harness)
        self.assertIn("os.environ['BROWSER_PORT'] = str(browser_port)", harness)

    def test_python_server_navigates_remote_browser_before_waiting_for_screencast(self):
        harness = (ROOT / 'tests' / 'python_server.py').read_text(encoding='utf-8')
        self.assertIn("'BROWSER_ALLOW_PRIVATE': '1'", harness)
        self.assertIn("address.fill(base + '/product.html')", harness)
        self.assertIn("address.press('Enter')", harness)
        self.assertIn("canvas.width > 300", harness)
        self.assertIn('Browser service output:', harness)

    def test_python_server_configures_remote_browser_token_for_ide_parent(self):
        harness = (ROOT / 'tests' / 'python_server.py').read_text(encoding='utf-8')
        self.assertIn("os.environ['BROWSER_TOKEN'] = 't'", harness)
        self.assertIn("Request(base + '/api/browser/config'", harness)
        self.assertIn('Remote Browser config endpoint PASS', harness)
        self.assertIn("browser_config.get('token') != 't'", harness)

    def test_python_server_captures_browser_diagnostics_before_playwright_closes(self):
        harness = (ROOT / 'tests' / 'python_server.py').read_text(encoding='utf-8')
        context_start = harness.index('with sync_playwright() as p:')
        diagnostic = harness.index('browser_ui = pg.evaluate', context_start)
        context_exit = harness.index('\nexcept Exception as error:', context_start)
        self.assertLess(diagnostic, context_exit)
        self.assertIn('diagnostics unavailable while browser context is open', harness)

    def test_playground_empty_preview_overlay_respects_hidden_state(self):
        playground = (ROOT / 'playground' / 'index.html').read_text(encoding='utf-8')
        self.assertIn('id="preview-empty"', playground)
        self.assertIn('id="preview-frame"', playground)
        self.assertIn('.pg-empty[hidden]{display:none}', playground)

    def test_preview_bridge_frame_stays_active_without_being_visible_or_focusable(self):
        playground = (ROOT / 'playground' / 'main.js').read_text(encoding='utf-8')
        self.assertIn("setupFrame.setAttribute('aria-hidden', 'true')", playground)
        self.assertIn('setupFrame.tabIndex = -1', playground)
        self.assertIn('left:-10000px', playground)
        self.assertNotIn('setupFrame.hidden = true', playground)

    def test_playground_csp_allows_only_the_npm_registry_for_runtime_installs(self):
        origin = f'http://127.0.0.1:{self.site_port}'
        _, _, playground_headers = self.fetch(origin, '/playground/')
        playground_csp = playground_headers.get('Content-Security-Policy', '')
        self.assertIn("connect-src 'self' https://registry.npmjs.org", playground_csp)

        _, _, marketing_headers = self.fetch(origin, '/')
        marketing_csp = marketing_headers.get('Content-Security-Policy', '')
        self.assertIn("connect-src 'self'", marketing_csp)
        self.assertNotIn('registry.npmjs.org', marketing_csp)

        _, _, workspace_headers = self.fetch(origin, '/workspace/')
        workspace_csp = workspace_headers.get('Content-Security-Policy', '')
        self.assertIn("'unsafe-eval'", workspace_csp)
        self.assertIn('https://registry.npmjs.org', workspace_csp)
        self.assertIn("worker-src 'self' blob:", workspace_csp)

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
        for path in ('/src/index.ts', '/package.json', '/.git/config', '/docs/HANDOFF.md', '/node_modules/', '/server/browser-server.mjs', '/workspace/src/main.js', '/workspace/package.json', '/workspace/package-lock.json'):
            with self.subTest(path=path):
                self.assert_not_exposed(origin, path)

    def test_ide_terminal_harness_reads_the_exposed_window_terminal(self):
        ide_test = (ROOT / 'tests' / 'ide.py').read_text(encoding='utf-8')
        self.assertIn('window.term?.buffer?.active?.length', ide_test)
        self.assertNotIn('{length:term.buffer.active.length}', ide_test)

    def test_ide_vm_integration_harness_explicitly_selects_vivari_runtime(self):
        ide_test = (ROOT / 'tests' / 'ide.py').read_text(encoding='utf-8')
        # This integration test exercises native shell commands and Vivari's npm
        # bootstrap. The default vanilla starter now infers Browser Runtime, whose
        # intentionally bounded command runner does not provide native OS commands.
        self.assertIn('/ide/?runtime=vivari', ide_test)

    def test_ide_vm_integration_waits_for_completed_startup_before_interacting(self):
        ide_test = (ROOT / 'tests' / 'ide.py').read_text(encoding='utf-8')
        # The HTML starts at "Starting…"; waiting for it to differ from an obsolete
        # "Booting…" sentinel races Vivari boot and can click before handlers exist.
        self.assertIn("status === 'Ready'", ide_test)
        self.assertIn('!run.disabled', ide_test)
        self.assertIn("mode?.value === 'vivari'", ide_test)
        self.assertIn("({TEXT})().includes('vanilla$')", ide_test)
        self.assertIn("Preparing Vivari npm package manager", ide_test)
        self.assertIn("node -p 6*7+1000", ide_test)
        self.assertIn('npm first-use bootstrap PASS', ide_test)

    def test_browser_harness_embedded_javascript_uses_safe_newline_comparison(self):
        browser_test = (ROOT / 'tests' / 'browser.py').read_text(encoding='utf-8')
        self.assertIn("result.stdout !== '42' + String.fromCharCode(10)", browser_test)

    def test_browser_harness_failure_diagnostics_cannot_wait_on_service_worker_frames(self):
        browser_test = (ROOT / 'tests' / 'browser.py').read_text(encoding='utf-8')
        diagnostic = browser_test.split('def diagnostic(', 1)[1].split('def wait_for_playground(', 1)[0]
        self.assertIn('def evaluate_bounded(', browser_test)
        self.assertNotIn('frame.evaluate(', diagnostic)
        self.assertIn('frame.is_detached()', diagnostic)
        self.assertIn("await runtime.save(\'autosave\')", browser_test)
        self.assertIn('storedValue', browser_test)

    def test_preview_proxy_has_cross_browser_message_and_request_deadlines(self):
        playground_main = (ROOT / 'playground' / 'main.js').read_text(encoding='utf-8')
        preview_worker = (ROOT / 'ide' / 'browser-runtime-preview-sw.js').read_text(encoding='utf-8')
        self.assertIn('within 30 seconds', playground_main)
        self.assertIn('runtime.request(port, path, String(method).toUpperCase(), 30_000)', playground_main)
        self.assertIn('setTimeout(() => resolve(null), 35_000)', preview_worker)
        self.assertIn('channel.port1.start()', preview_worker)

    def test_isolated_preview_setup_and_service_worker_are_allowlisted(self):
        origin = f'http://127.0.0.1:{self.preview_port}'
        _, setup, headers = self.fetch(origin, '/__browser-runtime-setup.html')
        self.assertIn(b'Browser Runtime preview bridge', setup)
        self.assertIn(b'const waitForController', setup)
        self.assertIn(b"addEventListener('controllerchange', check)", setup)
        self.assertIn(b'setInterval(check, 50)', setup)
        self.assertIn(b'requestControllerClaim(registration)', setup)
        self.assertIn(b'browser-runtime-claim-clients', setup)
        self.assertIn(b'const pending = new Map()', setup)
        playground_main = (ROOT / 'playground' / 'main.js').read_text(encoding='utf-8')
        self.assertIn('error.name}: ${error.message', playground_main)
        self.assertIn(b'browser-runtime-preview-response', setup)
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
        self.assertIn(b"data?.type !== 'browser-runtime-claim-clients'", worker)
        self.assertIn(b'await self.clients.claim()', worker)
        self.assertEqual(headers.get('Service-Worker-Allowed'), '/')
        self.assertIn("script-src 'self'", headers.get('Content-Security-Policy', ''))

    def test_site_stylesheet_does_not_request_a_csp_blocked_data_stylesheet(self):
        origin = f'http://127.0.0.1:{self.site_port}'
        _, css, _ = self.fetch(origin, '/assets/site.css')
        self.assertNotIn(b'data:text/css', css)

    def test_playground_preview_uses_request_ids_instead_of_retransferring_message_ports(self):
        playground = (ROOT / 'playground' / 'main.js').read_text(encoding='utf-8')
        setup = (ROOT / 'ide' / 'runtime-preview-setup.html').read_text(encoding='utf-8')
        self.assertIn('browser-runtime-preview-response', playground)
        self.assertIn('setupFrame?.contentWindow?.postMessage', playground)
        self.assertNotIn('event.ports?.[0]', playground)
        self.assertIn('request.port.postMessage(data.response)', setup)
        self.assertNotIn('}, [port]);', setup)

    def test_preview_origin_never_falls_back_to_serving_project_files(self):
        origin = f'http://127.0.0.1:{self.preview_port}'
        for path in ('/README.md', '/package.json', '/src/index.ts', '/node_modules/monaco-editor/min/vs/loader.js'):
            with self.subTest(path=path):
                self.assert_not_exposed(origin, path)
        with self.assertRaises(HTTPError) as caught:
            urlopen(origin + '/__browser_runtime_preview__/01234567-89ab-cdef-0123-456789abcdef/5173/', timeout=3)
        self.assertEqual(caught.exception.code, 503)


    def test_node_remote_browser_agent_defaults_devtools_args_to_an_object(self):
        source = (ROOT / 'server' / 'agent-client.mjs').read_text(encoding='utf-8')
        self.assertIn("args: args ?? {}", source)
        self.assertIn("message.type === 'error'", source)
        self.assertIn('rejectAll(new Error(', source)

    def test_devtools_ide_fixture_explicitly_selects_legacy_vivari_starter(self):
        source = (ROOT / 'tests' / 'devtools.py').read_text(encoding='utf-8')
        self.assertIn("/ide/?t=vanilla&runtime=vivari", source)
        self.assertIn("get_by_text('Count 0')", source)

    def test_ide_browser_runtime_preview_uses_request_id_relay_and_corp(self):
        ide_main = (ROOT / 'ide' / 'main.js').read_text(encoding='utf-8')
        preview_worker = (ROOT / 'ide' / 'browser-runtime-preview-sw.js').read_text(encoding='utf-8')
        self.assertIn("typeof data.requestId !== 'string'", ide_main)
        self.assertIn("type: 'browser-runtime-preview-response'", ide_main)
        self.assertIn("headers.set('cross-origin-embedder-policy', 'credentialless')", preview_worker)
        self.assertIn("headers.set('cross-origin-resource-policy', 'cross-origin')", preview_worker)
        self.assertNotIn('event.ports?.[0]', ide_main)
        self.assertIn("if (change.kind === 'reload') mini?.reload?.();", ide_main)
        self.assertIn('if(update.kind===\"reload\"){return;}', ide_main)
        self.assertIn('built-in-css-hmr', ide_main)

    def test_devtools_eval_locator_targets_the_exact_eval_row(self):
        harness = (ROOT / 'tests' / 'devtools.py').read_text(encoding='utf-8')
        self.assertIn(r"filter(has_text=re.compile(r'^\[eval\] > 1\+41\s+42$'))", harness)

    def test_template_harness_tracks_native_starters_and_actual_vite_port(self):
        harness = (ROOT / 'tests' / 'templates.py').read_text(encoding='utf-8')
        self.assertIn("BROWSER_NATIVE = {'react', 'vue'}", harness)
        self.assertIn("initial, clicked = 'Clicked 0 times', 'Clicked 1 times'", harness)
        self.assertIn('announced_port', harness)
        self.assertIn('selector.select_option', harness)
        self.assertIn('diagnostics(page, name, events)', harness)

    def test_public_site_is_a_self_contained_static_deployment_outside_the_npm_package(self):
        package = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))
        self.assertNotIn('site', package['files'])
        self.assertNotIn('index.html', package['files'])
        self.assertEqual(package['name'], '@gc_synapse/browser-runtime')
        public_url = 'https://browser-runtime-nu.vercel.app'
        self.assertEqual(package['homepage'], public_url + '/')
        release_check = (ROOT / 'scripts' / 'check-release.mjs').read_text(encoding='utf-8')
        self.assertIn("const expectedHomepage = '" + public_url + "/'", release_check)
        readme = (ROOT / 'README.md').read_text(encoding='utf-8')
        self.assertIn(public_url, readme)
        verify = (ROOT / 'scripts' / 'verify-package.mjs').read_text(encoding='utf-8')
        self.assertIn("path.startsWith('site/')", verify)
        self.assertIn("path === 'index.html'", verify)
        self.assertIn("__pycache__", verify)
        self.assertIn("generated Python bytecode", verify)
        for filename in ('index.html', 'product.html', 'journey.html', 'team.html', 'security.html', 'docs.html', '404.html'):
            content = (ROOT / 'site' / filename).read_text(encoding='utf-8')
            self.assertNotIn('/site/', content, filename)
            self.assertNotIn('href="/playground/"', content, filename)
            self.assertNotIn('href="/docs/public/', content, filename)
        for filename in ('index.html', 'product.html', 'journey.html'):
            content = (ROOT / 'site' / filename).read_text(encoding='utf-8')
            self.assertNotIn('https://github.com/SYNAPSE-DVSPC/browser-runtime', content, filename)
        team_page = (ROOT / 'site' / 'team.html').read_text(encoding='utf-8')
        self.assertIn('mailto:udoedimek3@gmail.com', team_page)
        self.assertIn('udoedimek3@gmail.com', team_page)
        docs_prefix = 'https://github.com/SYNAPSE-DVSPC/browser-runtime/blob/main/docs/public/'
        docs_page = (ROOT / 'site' / 'docs.html').read_text(encoding='utf-8')
        for filename in ('OVERVIEW.md', 'CONTRIBUTING.md', 'API.md', 'PROJECT_INTELLIGENCE.md', 'LANGUAGES.md', 'DEVTOOLS.md', 'SECURITY.md', 'FASTAPI_SIDECAR.md', 'RELEASING.md'):
            self.assertIn(docs_prefix + filename, docs_page)
        security_page = (ROOT / 'site' / 'security.html').read_text(encoding='utf-8')
        self.assertIn(docs_prefix + 'SECURITY.md', security_page)
        team_page = (ROOT / 'site' / 'team.html').read_text(encoding='utf-8')
        self.assertIn(docs_prefix + 'CONTRIBUTING.md', team_page)
        for filename in ('docs.html', 'security.html', 'team.html'):
            content = (ROOT / 'site' / filename).read_text(encoding='utf-8')
            self.assertNotIn('@beta', content, filename)
            self.assertNotIn('https://unpkg.com/@gc_synapse/browser-runtime', content, filename)
        self.assertIn('https://www.npmjs.com/package/@gc_synapse%2Fbrowser-runtime', docs_page)
        headers = (ROOT / 'site' / '_headers').read_text(encoding='utf-8')
        self.assertIn('Content-Security-Policy:', headers)
        guide = (ROOT / 'docs' / 'SITE-HOSTING.md').read_text(encoding='utf-8')
        self.assertIn('Root directory (advanced) | site', guide)
        self.assertIn('Include paths | `site/*`', guide)
        self.assertIn('Build watch paths', guide)
        self.assertIn(public_url + '/', guide)
        release = (ROOT / 'docs' / 'public' / 'RELEASING.md').read_text(encoding='utf-8')
        self.assertIn(public_url + '/', release)

    def test_ide_server_routes_the_standalone_public_site_without_shadowing_vivari_assets(self):
        ide = (ROOT / 'ide' / 'serve.py').read_text(encoding='utf-8')
        self.assertIn("'/product.html': 'product.html'", ide)
        self.assertIn("os.path.join(ROOT, 'site', public_site_pages[p])", ide)
        self.assertIn("asset_name in {'site.css', 'site.js', 'favicon.svg', 'social-card.svg', 'social-card.png'}", ide)
        self.assertIn("os.path.join(ROOT, 'site', 'assets', asset_name)", ide)
        self.assertIn("vm = p.startswith(('/assets/', '/vendor/', '/vivari/'))", ide)
        self.assertIn("self.directory = os.path.join(ROOT, '.vivari') if vm else ROOT", ide)

if __name__ == '__main__':
    unittest.main(verbosity=2)
