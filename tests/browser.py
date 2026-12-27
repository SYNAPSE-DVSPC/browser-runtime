#!/usr/bin/env python3
"""Cross-browser end-to-end checks against the real Playground and preview host."""
import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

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
            raise RuntimeError('site and preview ports collided')
        return ports
    finally:
        for sock in sockets:
            sock.close()


def start_site():
    site_port, preview_port = free_port_pair()
    env = {
        **os.environ,
        'HOST': '127.0.0.1',
        'PORT': str(site_port),
        'PREVIEW_PORT': str(preview_port),
        'IDE_PORT': '8080',
        'BROWSER_PORT': '8090',
    }
    process = subprocess.Popen(
        [sys.executable, str(ROOT / 'scripts' / 'serve-site.py')],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    base_url = f'http://127.0.0.1:{site_port}'
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError('Playground site server exited before becoming ready')
        try:
            with urlopen(base_url + '/playground/', timeout=0.5) as response:
                if response.status == 200:
                    return process, base_url
        except (OSError, URLError):
            time.sleep(0.1)
    process.terminate()
    process.wait(timeout=3)
    raise RuntimeError('Playground site server did not become ready')


def stop_site(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def evaluate_bounded(page, expression, timeout_ms=30_000):
    """Evaluate page-side work with a deadline so a stalled runtime cannot hang the suite."""
    script = f"""async () => {{
      let timer;
      try {{
        return await Promise.race([
          Promise.resolve(({expression})()),
          new Promise((_, reject) => {{
            timer = setTimeout(() => reject(new Error('browser test evaluation timed out after {timeout_ms} ms')), {timeout_ms});
          }})
        ]);
      }} finally {{
        clearTimeout(timer);
      }}
    }}"""
    return page.evaluate(script)


def diagnostic(page, browser_name, stage, error):
    try:
        status = page.locator('#runtime-status').inner_text(timeout=1500)
    except Exception:
        status = '<unavailable>'
    try:
        output = page.locator('#output').inner_text(timeout=1500)[-5000:]
    except Exception:
        output = '<unavailable>'
    try:
        preview = page.locator('#preview-state').inner_text(timeout=1500)
    except Exception:
        preview = '<unavailable>'
    try:
        url = page.url
    except Exception:
        url = '<unavailable>'
    try:
        frame_url = page.locator('#preview-frame').get_attribute('src', timeout=1500)
    except Exception:
        frame_url = '<unavailable>'
    try:
        frame_body = page.frame_locator('#preview-frame').locator('body').inner_text(timeout=2500)[:3000]
    except Exception as frame_error:
        frame_body = f'<unavailable: {frame_error}>'
    # Never evaluate JavaScript in every frame during failure reporting. In Firefox,
    # ServiceWorkerContainer.getRegistrations() can remain pending for a detached or
    # transitioning cross-origin frame; Playwright's frame.evaluate has no timeout,
    # which made diagnostics themselves hang indefinitely after the real assertion.
    frames = []
    try:
        for frame in page.frames:
            try:
                frames.append({
                    'url': frame.url,
                    'name': frame.name,
                    'detached': frame.is_detached(),
                })
            except Exception as frame_error:
                frames.append({'state': f'<unavailable: {frame_error}>'})
    except Exception as frames_error:
        frames = [f'<frame enumeration unavailable: {frames_error}>']
    events = getattr(page, '_browser_runtime_events', [])
    print(
        f'{browser_name} FAIL at {stage}: {error}\n'
        f'  URL: {url}\n  Runtime: {status}\n'
        f'  Preview: {preview}\n  Preview URL: {frame_url}\n'
        f'  Preview document: {frame_body}\n  Frames: {frames}\n'
        f'  Browser events: {events[-50:]}\n'
        f'  Output:\n{output}',
        flush=True,
    )


def wait_for_playground(page, base_url, template):
    page.goto(f'{base_url}/playground/?template={template}', wait_until='domcontentloaded')
    # A working runtime alone is insufficient: this suite exercises the isolated
    # preview, so wait for the actual second-origin Service Worker bridge too.
    page.wait_for_function(
        "window.runtime && document.querySelector('#run') && "
        "!document.querySelector('#run').disabled && "
        "document.querySelector('#runtime-status').textContent.toLowerCase().includes('preview connected')",
        timeout=60_000,
    )


def start_and_check_counter(page, expected='Clicked'):
    page.locator('#run').click()
    # The empty-state overlay must actually leave the hit-testing tree when the
    # preview iframe is shown; the hidden attribute alone is not enough if CSS
    # assigns the overlay its own display value.
    page.locator('#preview-empty').wait_for(state='hidden', timeout=180_000)
    page.locator('#preview-frame').wait_for(state='visible', timeout=15_000)
    preview = page.frame_locator('#preview-frame')
    initial = f'{expected} 0 times'
    incremented = f'{expected} 1 times'
    try:
        preview.get_by_role('button', name=initial).wait_for(timeout=60_000)
    except Exception as error:
        try:
            body = preview.locator('body').inner_text(timeout=2500)[:3000]
        except Exception:
            body = '<preview document unavailable>'
        raise RuntimeError(f'preview did not render {initial!r}; iframe body: {body}') from error
    preview.get_by_role('button', name=initial).click()
    preview.get_by_role('button', name=incremented).wait_for(timeout=15_000)
    return preview


site_process, base_url = start_site()
failed = False
try:
    with sync_playwright() as playwright:
        names = ['chromium', 'firefox', 'webkit']
        if os.environ.get('CI'):
            # CI installs Chromium explicitly; local runs exercise every installed engine.
            names = ['chromium']

        for name in names:
            print(f'{name} START', flush=True)
            try:
                browser = getattr(playwright, name).launch()
            except Exception as error:
                print(f'{name} NOT TESTED (browser binary unavailable): {error}', flush=True)
                if os.environ.get('CI'):
                    failed = True
                continue

            page = browser.new_page()
            page._browser_runtime_events = []
            page.on('pageerror', lambda error, p=page: p._browser_runtime_events.append(f'pageerror: {error}'))
            page.on('console', lambda message, p=page: p._browser_runtime_events.append(f'console {message.type}: {message.text}') if message.type in ('error', 'warning') else None)
            def describe_frame(frame):
                try:
                    return f'name={frame.name!r} url={frame.url!r} detached={frame.is_detached()}'
                except Exception as frame_error:
                    return f'<frame details unavailable: {frame_error}>'

            def record_request(request, p=page):
                if not any(token in request.url for token in ('__browser_runtime_preview__', '__browser-runtime-setup.html', 'browser-runtime-preview-sw.js')):
                    return
                try:
                    frame_info = describe_frame(request.frame)
                except Exception as frame_error:
                    frame_info = f'<request frame unavailable: {frame_error}>'
                try:
                    navigation = request.is_navigation_request()
                except Exception:
                    navigation = '<unavailable>'
                p._browser_runtime_events.append(
                    f'request {request.method} type={request.resource_type} navigation={navigation} '
                    f'{frame_info} url={request.url}'
                )

            def record_response(response, p=page):
                if not any(token in response.url for token in ('__browser_runtime_preview__', '__browser-runtime-setup.html', 'browser-runtime-preview-sw.js')):
                    return
                request = response.request
                try:
                    frame_info = describe_frame(request.frame)
                except Exception as frame_error:
                    frame_info = f'<response frame unavailable: {frame_error}>'
                try:
                    navigation = request.is_navigation_request()
                except Exception:
                    navigation = '<unavailable>'
                headers = response.headers
                selected = {key: headers.get(key) for key in (
                    'content-type', 'content-length', 'content-disposition',
                    'content-security-policy', 'x-content-type-options', 'location'
                ) if headers.get(key) is not None}
                try:
                    from_service_worker = response.from_service_worker
                except Exception:
                    from_service_worker = '<unavailable>'
                p._browser_runtime_events.append(
                    f'response {response.status} from_service_worker={from_service_worker} '
                    f'type={request.resource_type} navigation={navigation} {frame_info} '
                    f'headers={selected} url={response.url}'
                )

            page.on('requestfailed', lambda request, p=page: p._browser_runtime_events.append(f'requestfailed: {request.method} {request.url} · {request.failure}'))
            page.on('request', record_request)
            page.on('response', record_response)
            page.on('download', lambda download, p=page: p._browser_runtime_events.append(f'download: {download.suggested_filename}'))
            page.context.on('serviceworker', lambda worker, p=page: (p._browser_runtime_events.append(f'serviceworker: {worker.url}'), worker.on('console', lambda message: p._browser_runtime_events.append(f'serviceworker console {message.type}: {message.text}'))))
            page.on('frameattached', lambda frame, p=page: p._browser_runtime_events.append(f'frameattached: {describe_frame(frame)}'))
            page.on('framenavigated', lambda frame, p=page: p._browser_runtime_events.append(f'framenavigated: {describe_frame(frame)}'))
            stage = 'Playground and isolated preview boot'
            print(f'{name} RUNNING · Playground and isolated preview boot', flush=True)
            try:
                wait_for_playground(page, base_url, 'react')

                stage = 'React starter render and interaction'
                print(f'{name} RUNNING · React starter render and interaction', flush=True)
                preview = start_and_check_counter(page)

                stage = 'React editor persistence and watched preview reload'
                print(f'{name} RUNNING · React editor persistence and watched preview reload', flush=True)
                evaluate_bounded(
                    page,
                    """() => {
                      const replacement = value => value.replaceAll('Clicked', 'Pressed');
                      const model = window.monaco?.editor?.getModels?.()[0];
                      if (model) {
                        model.setValue(replacement(model.getValue()));
                      } else {
                        const fallback = document.querySelector('#fallback-code');
                        if (!fallback) throw new Error('Neither Monaco nor the supported editor fallback is available');
                        fallback.value = replacement(fallback.value);
                        fallback.dispatchEvent(new Event('input', { bubbles: true }));
                      }
                    }"""
                )
                page.wait_for_function(
                    "window.runtime && runtime.readText('client.tsx').includes('Pressed')",
                    timeout=15_000,
                )
                preview.get_by_role('button', name='Pressed 0 times').wait_for(timeout=45_000)
                preview.get_by_role('button', name='Pressed 0 times').click()
                preview.get_by_role('button', name='Pressed 1 times').wait_for(timeout=15_000)

                stage = 'Vue starter navigation and render'
                print(f'{name} RUNNING · Vue starter navigation and render', flush=True)
                page.locator('#starter-select').select_option('vue')
                page.wait_for_url('**/playground/?template=vue', timeout=15_000)
                page.wait_for_function(
                    "window.runtime && !document.querySelector('#run').disabled && "
                    "document.querySelector('#runtime-status').textContent.toLowerCase().includes('preview connected')",
                    timeout=60_000,
                )
                preview = start_and_check_counter(page)

                # Stop the watch process before filesystem/process probes so those
                # probes don't intentionally trigger another app restart.
                page.locator('#stop').click()
                page.wait_for_function('runtime.inspect().ports.length === 0', timeout=10_000)

                stage = 'Runtime package install and network boundary'
                print(f'{name} RUNNING · Runtime package install and network boundary', flush=True)
                result = evaluate_bounded(
                    page,
                    """async () => {
                      const install = await runtime.exec('npm', ['install', 'buffer'], { timeoutMs: 120000 }).wait();
                      if (install.status !== 'completed') throw new Error('buffer install failed: ' + JSON.stringify(install));
                      const script = `console.log(Buffer.from('hi').toString('base64'));` +
                        `fetch('http://localhost:${location.port}/README.md',{mode:'no-cors'})` +
                        `.then(()=>process.exit(0),()=>process.exit(7));setTimeout(()=>{},3000)`;
                      await runtime.writeFile('net.js', script);
                      const process = await runtime.exec('node', ['net.js']).wait();
                      return { stdout: process.stdout, exitCode: process.exitCode, status: process.status };
                    }""",
                    timeout_ms=150_000,
                )
                assert result == {'stdout': 'aGk=\n', 'exitCode': 7, 'status': 'failed'}, result

                stage = 'Workspace throughput and process execution'
                print(f'{name} RUNNING · Workspace throughput and process execution', flush=True)
                performance = evaluate_bounded(
                    page,
                    """async () => {
                      const measure = async action => {
                        const start = performance.now(); await action();
                        return Math.round(performance.now() - start);
                      };
                      const write1000filesMs = await measure(() => {
                        for (let i = 0; i < 1000; i++) runtime.writeFile('bench/b' + i, 'x');
                      });
                      const processRunMs = await measure(async () => {
                        runtime.writeFile('bench/run.js', 'console.log(42)');
                        const result = await runtime.exec('node', ['bench/run.js']).wait();
                        if (result.status !== 'completed' || result.stdout !== '42' + String.fromCharCode(10)) {
                          throw new Error('node execution failed: ' + JSON.stringify(result));
                        }
                      });
                      return { write1000filesMs, processRunMs };
                    }""",
                    timeout_ms=45_000,
                )

                stage = 'Timeout, rejection and normal process completion'
                print(f'{name} RUNNING · Timeout, rejection and normal process completion', flush=True)
                outcomes = evaluate_bounded(
                    page,
                    """async () => {
                      const run = async source => {
                        await runtime.writeFile('bench/state.js', source);
                        const result = await runtime.exec('node', ['bench/state.js'], { timeoutMs: 1500 }).wait();
                        return result.status;
                      };
                      return [
                        await run('for(;;){}'),
                        await run('Promise.reject(new Error("x"))'),
                        await run('process.exit(0)'),
                      ];
                    }""",
                    timeout_ms=20_000,
                )
                assert outcomes == ['timeout', 'failed', 'completed'], outcomes

                stage = 'IndexedDB workspace restore after reload'
                print(f'{name} RUNNING · IndexedDB workspace restore after reload', flush=True)
                saved = evaluate_bounded(
                    page,
                    """async () => {
                      runtime.writeFile('keep.txt', 'saved');
                      await runtime.save('autosave');
                      return { workspaceId: runtime.workspaceId, value: runtime.readText('keep.txt') };
                    }""",
                    timeout_ms=15_000,
                )
                assert saved['value'] == 'saved', saved
                page.reload(wait_until='commit')
                page.wait_for_function(
                    "window.runtime && document.querySelector('#run') && !document.querySelector('#run').disabled",
                    timeout=45_000,
                )
                restore_state = evaluate_bounded(
                    page,
                    """async () => {
                      const workspaceId = runtime.workspaceId;
                      const stored = await new Promise((resolve, reject) => {
                        const open = indexedDB.open('browser-runtime', 1);
                        open.onerror = () => reject(open.error || new Error('IndexedDB open failed'));
                        open.onsuccess = () => {
                          const db = open.result;
                          if (!db.objectStoreNames.contains('fs')) { db.close(); resolve(null); return; }
                          const tx = db.transaction('fs', 'readonly');
                          const request = tx.objectStore('fs').get(['workspace', workspaceId, 'autosave']);
                          request.onerror = () => { db.close(); reject(request.error || new Error('snapshot read failed')); };
                          request.onsuccess = () => {
                            const snapshot = request.result;
                            const entry = Array.isArray(snapshot) ? snapshot.find(([path]) => path === '/workspace/keep.txt') : null;
                            const value = entry?.[1]?.data ? new TextDecoder().decode(entry[1].data) : null;
                            db.close(); resolve(value);
                          };
                        };
                      });
                      return {
                        workspaceId,
                        expectedWorkspaceId: __EXPECTED_WORKSPACE_ID__,
                        runtimeValue: runtime.readText('keep.txt'),
                        storedValue: stored,
                        files: runtime.list(),
                      };
                    }""".replace('__EXPECTED_WORKSPACE_ID__', json.dumps(saved['workspaceId'])),
                    timeout_ms=10_000,
                )
                assert restore_state['workspaceId'] == saved['workspaceId'] and restore_state['runtimeValue'] == 'saved', restore_state

                print(
                    f'{name} PASS · 1000 writes {performance["write1000filesMs"]}ms · '
                    f'process {performance["processRunMs"]}ms',
                    flush=True,
                )
            except Exception as error:
                failed = True
                diagnostic(page, name, stage, error)
            finally:
                try:
                    browser.close()
                except Exception as close_error:
                    print(f'{name} CLEANUP WARNING · {close_error}', flush=True)
finally:
    stop_site(site_process)

sys.exit(failed)
