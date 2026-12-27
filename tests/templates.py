# Usage: python3 tests/templates.py react vue ...  (after setup-vivari.sh and npm run build)
import json
import re
import sys
import threading

sys.path.insert(0, 'ide')
from serve import server
from playwright.sync_api import sync_playwright


s = server(0)
server_thread = threading.Thread(target=s.serve_forever, name='template-test-http', daemon=True)
server_thread.start()

TERMINAL = """() => {
  const terminal = window.term;
  if (!terminal?.buffer?.active) return '';
  return Array.from(
    { length: terminal.buffer.active.length },
    (_, index) => terminal.buffer.active.getLine(index)?.translateToString(true) ?? ''
  ).join('\\n').trim();
}"""
BROWSER_NATIVE = {'react', 'vue'}
INTERACTIVE = {'react', 'vue', 'svelte', 'solid', 'preact', 'lit'}
PREFERRED_PORTS = (5173, 4173, 3000, 8080, 8000, 4200, 4321, 5000)


def terminal_text(page):
    return page.evaluate(TERMINAL)


def wait_for_runtime_port(page, name, timeout=180_000):
    """Wait for a listening app port and select the port announced by the server.

    Vite can move to the next port when its default is occupied. Vivari lists
    fallback ports in the picker but does not automatically select every one.
    """
    page.wait_for_function(
        "() => !!window.rt && Array.isArray(window.rt.inspect?.().ports) && window.rt.inspect().ports.length > 0",
        timeout=timeout,
    )
    ports = page.evaluate('() => window.rt.inspect().ports')
    terminal = terminal_text(page)
    announced = re.search(r'https?://(?:localhost|127\.0\.0\.1):(\d+)', terminal)
    announced_port = int(announced.group(1)) if announced else None
    if announced_port in ports:
        port = announced_port
    else:
        port = next((candidate for candidate in PREFERRED_PORTS if candidate in ports), ports[0])

    selector = page.locator(
        '#view select[data-action="ports"]' if name in BROWSER_NATIVE
        else '#view select[data-a="ports"]'
    )
    if selector.count() and selector.input_value() != str(port):
        selector.select_option(str(port), timeout=10_000)
    return {'ports': ports, 'selectedPort': port, 'terminal': terminal}


def diagnostics(page, name, events):
    try:
        runtime = page.evaluate('() => window.rt?.inspect?.() ?? null')
    except Exception as error:
        runtime = {'error': str(error)}
    try:
        terminal = terminal_text(page)[-1800:]
    except Exception as error:
        terminal = f'<terminal unavailable: {error}>'
    try:
        iframe = page.locator('#view iframe').first
        frame_url = iframe.evaluate('(frame) => frame.src') if iframe.count() else None
    except Exception as error:
        frame_url = f'<iframe unavailable: {error}>'
    try:
        frames = [{'url': frame.url, 'name': frame.name} for frame in page.frames]
        frame_body = None
        for frame in page.frames:
            if frame.parent_frame is page.main_frame and frame.url and frame.url != 'about:blank':
                try:
                    frame_body = frame.locator('body').inner_text(timeout=1500)[:1000]
                except Exception as error:
                    frame_body = f'<preview body unavailable: {error}>'
                break
    except Exception as error:
        frames, frame_body = [{'error': str(error)}], None
    try:
        status = page.locator('#status').inner_text(timeout=1000)
        runtime_mode = page.locator('#runtime-mode').input_value(timeout=1000)
    except Exception as error:
        status, runtime_mode = f'<status unavailable: {error}>', None
    return {
        'template': name,
        'status': status,
        'runtimeMode': runtime_mode,
        'runtime': runtime,
        'previewFrameSrc': frame_url,
        'frames': frames,
        'previewBody': frame_body,
        'terminalTail': terminal,
        'consoleErrors': events['console'][-12:],
        'pageErrors': events['page'][-12:],
        'failedRequests': events['requests'][-12:],
    }


failed = False
try:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for name in sys.argv[1:]:
            page = browser.new_page()
            events = {'console': [], 'page': [], 'requests': []}
            page.on('console', lambda message, bucket=events['console']: bucket.append(f'{message.type}: {message.text}') if message.type == 'error' else None)
            page.on('pageerror', lambda error, bucket=events['page']: bucket.append(str(error)))
            page.on('requestfailed', lambda request, bucket=events['requests']: bucket.append(f'{request.method} {request.url}: {request.failure}'))
            try:
                # React and Vue use the first-party Browser Runtime templates.
                # Other framework starters exercise the Vivari VM.
                runtime_mode = 'browser' if name in BROWSER_NATIVE else 'vivari'
                page.goto(f'http://127.0.0.1:{s.server_port}/ide/?t={name}&runtime={runtime_mode}')
                page.wait_for_function(
                    "() => document.querySelector('#status')?.textContent?.trim().startsWith('Ready') && "
                    "document.querySelector('#runtime-mode')?.value === "
                    "(new URLSearchParams(location.search).get('runtime')) && !!window.rt && !!window.term",
                    timeout=90_000,
                )
                page.click('#run', timeout=10_000)

                if name in BROWSER_NATIVE:
                    wait_for_runtime_port(page, name)
                    initial, clicked = 'Clicked 0 times', 'Clicked 1 times'
                    source_from, source_to, updated = 'Clicked ', 'Total ', 'Total 0 times'
                elif name in INTERACTIVE:
                    wait_for_runtime_port(page, name)
                    initial, clicked = 'Count 0', 'Count 1'
                    source_from, source_to, updated = 'Count ', 'Total ', 'Total 0'
                elif name in ('python', 'sqlite', 'postgres', 'lua', 'ruby', 'prolog'):
                    page.wait_for_function(f"({TERMINAL})().includes('42')", timeout=90_000)
                    print(name, 'PASS', flush=True)
                    continue
                else:
                    wait_for_runtime_port(page, name)
                    if name == 'graphql':
                        address = page.locator('#view input')
                        page.wait_for_function("() => document.querySelector('#view input')?.value.includes('3000')", timeout=30_000)
                        address.fill('localhost:3000/graphql?query={hello}')
                        address.press('Enter')
                        page.frame_locator('#view iframe').get_by_text('hello from graphql').wait_for(timeout=20_000)
                    else:
                        page.frame_locator('#view iframe').get_by_text('hello from ' + name.split('-')[-1]).wait_for(timeout=90_000)
                    if name == 'express':
                        page.locator('#view input').fill('localhost:3000/nope')
                        page.locator('#view input').press('Enter')
                        page.frame_locator('#view iframe').get_by_text('Cannot GET /nope').wait_for(timeout=15_000)
                        page.click('#view [data-a=back]')
                        page.frame_locator('#view iframe').get_by_text('hello from express').wait_for(timeout=15_000)
                    print(name, 'PASS', flush=True)
                    continue

                preview_frame = page.frame_locator('#view iframe')
                preview_frame.get_by_text(initial, exact=True).wait_for(timeout=150_000)
                preview_frame.get_by_text(initial, exact=True).click(timeout=15_000)
                preview_frame.get_by_text(clicked, exact=True).wait_for(timeout=10_000)
                page.wait_for_timeout(1000)
                changed = page.evaluate(
                    "([fromText, toText]) => { const before = editor.getValue(); "
                    "const after = before.replace(fromText, toText); "
                    "if (after === before) throw new Error('starter source did not contain ' + fromText); "
                    "editor.setValue(after); return true; }",
                    [source_from, source_to],
                )
                if not changed:
                    raise AssertionError('editor source update was not applied')
                preview_frame.get_by_text(updated, exact=True).wait_for(timeout=45_000)
                print(name, 'PASS', flush=True)
            except Exception as error:
                failed = True
                try:
                    detail = diagnostics(page, name, events)
                except Exception as diagnostic_error:
                    detail = {'template': name, 'diagnosticError': str(diagnostic_error)}
                print(f'{name} FAIL {type(error).__name__}: {str(error).splitlines()[0][:220]} | diagnostics: {json.dumps(detail, ensure_ascii=False)}', flush=True)
            finally:
                try:
                    page.close()
                except Exception:
                    pass
        browser.close()
finally:
    s.shutdown()
    server_thread.join(timeout=5)
    s.server_close()
    preview_server = getattr(s, 'preview_server', None)
    preview_thread = getattr(s, 'preview_thread', None)
    if preview_server:
        preview_server.shutdown()
        if preview_thread:
            preview_thread.join(timeout=5)
        preview_server.server_close()

sys.exit(bool(failed))
