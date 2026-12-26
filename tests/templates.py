# Usage: python3 tests/templates.py react vue ...  (after setup-vivari.sh and npm run build)
import re, sys, threading
sys.path.insert(0, 'ide'); from serve import server
from playwright.sync_api import sync_playwright
s = server(0); threading.Thread(target=s.serve_forever, daemon=True).start()
TEXT = "()=>Array.from({length:term.buffer.active.length},(_,i)=>term.buffer.active.getLine(i).translateToString(true)).join('\\n').trim().slice(-300)"
failed = False
with sync_playwright() as p:
    browser = p.chromium.launch()
    for name in sys.argv[1:]:
        pg = browser.new_page()
        try:
            pg.goto(f'http://127.0.0.1:{s.server_port}/ide/?t={name}')
            pg.wait_for_function("document.querySelector('#status').textContent==='Ready'", timeout=60000)
            pg.click('#run'); v = pg.frame_locator('#view iframe')
            if name in ('react', 'vue', 'svelte', 'solid', 'preact', 'lit'):
                v.get_by_text('Count 0').click(timeout=90000); v.get_by_text('Count 1').wait_for(timeout=10000)
                pg.wait_for_timeout(1000); pg.evaluate("editor.setValue(editor.getValue().replace('Count ', 'Total '))")
                v.get_by_text(re.compile(r'Total \d')).wait_for(timeout=30000)
            elif name in ('python', 'sqlite', 'postgres', 'lua', 'ruby', 'prolog'): pg.wait_for_function(f"({TEXT})().includes('42')", timeout=60000)
            elif name == 'graphql':
                pg.wait_for_function("document.querySelector('#view input').value.includes('3000')", timeout=90000)
                pg.fill('#view input', 'localhost:3000/graphql?query={hello}'); pg.press('#view input', 'Enter'); v.get_by_text('hello from graphql').wait_for(timeout=20000)
            else:
                v.get_by_text('hello from ' + name.split('-')[-1]).wait_for(timeout=90000)
                if name == 'express':  # mini browser: address bar and back
                    pg.fill('#view input', 'localhost:3000/nope'); pg.press('#view input', 'Enter'); v.get_by_text('Cannot GET /nope').wait_for(timeout=15000)
                    pg.click('#view [data-a=back]'); v.get_by_text('hello from express').wait_for(timeout=15000)
            print(name, 'PASS', flush=True)
        except Exception as e:
            failed = True; print(name, 'FAIL', str(e).split('\n')[0][:120], '| term:', pg.evaluate(TEXT) if pg.evaluate('!!window.term') else '', flush=True)
        pg.close()
sys.exit(failed)
