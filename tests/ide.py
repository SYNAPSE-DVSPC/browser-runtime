import sys, threading
sys.path.insert(0, 'ide'); from serve import server
from playwright.sync_api import sync_playwright
s = server(0); threading.Thread(target=s.serve_forever, daemon=True).start()
failed = False
TEXT = "()=>Array.from({length:window.term?.buffer?.active?.length || 0},(_,i)=>window.term.buffer.active.getLine(i).translateToString(true)).join('\\n')"
with sync_playwright() as p:
    pg = p.chromium.launch().new_page(viewport={'width': 1360, 'height': 800})
    pg.goto(f'http://127.0.0.1:{s.server_port}/ide/?runtime=vivari')
    try:
        # The HTML's initial status is "Starting…", so checking only that it is
        # not "Booting…" returns before Vivari and the IDE controls are ready.
        # Wait for the final startup state and the actual interactive shell prompt.
        pg.wait_for_function("""() => {
          const status = document.querySelector('#status')?.textContent?.trim();
          const run = document.querySelector('#run');
          const mode = document.querySelector('#runtime-mode');
          return status === 'Ready' && !!run && !run.disabled && mode?.value === 'vivari' && !!window.rt && !!window.term;
        }""", timeout=150000)
        print('Vivari IDE runtime ready PASS')
        pg.wait_for_function(f"({TEXT})().includes('vanilla$')", timeout=30000)
        pg.click('#terminal'); pg.keyboard.type('node -p 6*7+1000\n'); pg.wait_for_function(f"({TEXT})().includes('1042')", timeout=30000); print('terminal PASS')
        pg.evaluate('''async()=>{await rt.writeFile('tag.jsx', "export const Tag = () => <i>jsx ok</i>;");
          await rt.writeFile('App.tsx', "import { createRoot } from 'react-dom/client';\\nimport { Tag } from './tag.jsx';\\nconst label: string = 'tsx ok';\\ncreateRoot(document.body.appendChild(document.createElement('div'))).render(<><b>{label}</b><Tag /></>);");
          editor.setValue("import './App.tsx';\\n" + editor.getValue())}''')
        pg.click('#run'); v = pg.frame_locator('#view iframe')
        pg.wait_for_function(f"({TEXT})().includes('Preparing Vivari npm package manager…')", timeout=30000)
        print('Vivari npm bootstrap started PASS')
        pg.wait_for_function(f"/npm \\d+\\.\\d+\\.\\d+ ready/.test(({TEXT})())", timeout=150000)
        print('npm first-use bootstrap PASS')
        v.get_by_text('Count 0').click(timeout=150000); v.get_by_text('Count 1').wait_for(); print('preview PASS')
        try: v.get_by_text('tsx ok').wait_for(timeout=20000); v.get_by_text('jsx ok').wait_for(timeout=5000); print('main.js imports tsx+jsx PASS')
        except Exception: failed = True; print('main.js imports tsx+jsx FAIL')
        pg.wait_for_timeout(4000); v.get_by_text('Count 1').wait_for(timeout=1000); print('no reload loop PASS')
        pg.evaluate("editor.setValue(editor.getValue().replace('Count ','Total '))")
        try: v.get_by_text('Total 0').wait_for(timeout=30000); print('live update PASS')
        except Exception: failed = True; print('live update FAIL')
        pg.evaluate("localStorage.setItem('secret','host-only')")
        pg.evaluate("""editor.setValue(editor.getValue()+"\\nlet seen; try { seen = 'parent readable ' + !!window.parent.document.body; } catch { seen = 'parent blocked'; }\\ndocument.body.append(seen + ' secret:' + localStorage.getItem('secret'));\\n")""")
        v.get_by_text('parent blocked secret:null').wait_for(timeout=30000); print('preview isolated PASS')
        pg.click('#stop'); pg.wait_for_timeout(1500); pg.click('#terminal'); pg.keyboard.type('node -p 5*5+2000\n'); pg.wait_for_function(f"({TEXT})().includes('2025')", timeout=20000); print('stop PASS')
    except Exception as e:
        failed = True
        pg.screenshot(path='/tmp/ide.png'); print('FAIL', str(e)[:300], '| status:', pg.inner_text('#status'), '| runtime:', pg.locator('#runtime-mode').input_value(), '| run_disabled:', pg.locator('#run').is_disabled(), '| term:', pg.evaluate(TEXT).strip()[-500:] if pg.evaluate('!!window.term') else '<terminal not initialized>')
sys.exit(bool(failed))
