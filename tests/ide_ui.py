"""Static regression checks for the IDE's workspace controls and pane layout."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
html = (ROOT / 'ide' / 'index.html').read_text(encoding='utf-8')
main = (ROOT / 'ide' / 'main.js').read_text(encoding='utf-8')
devtools = (ROOT / 'src' / 'devtools.ts').read_text(encoding='utf-8')

checks = {
    'Explorer exposes create file and folder controls': 'id="new"' in html and 'id="new-folder"' in html,
    'Editor exposes delete-current-file control': 'id="delete-current"' in html,
    'Tree has a dedicated workspace navigation region': 'id="files"' in html and 'aria-label="Project files"' in html,
    'Three splitter handles expose accessible separator roles': html.count('role="separator"') >= 3,
    'Splitter preferences are persisted': 'runtime-ide-pane-sizes' in main,
    'Explorer builds a true nested tree from directories and files': 'rt.listTree()' in main and 'renderNode(dir, depth + 1)' in main,
    'IDE preview sandbox explicitly permits user-triggered report downloads': 'allow-downloads' in main,
    'Editor refuses to open folder paths as source files': 'tree.directories.includes(path)' in main and 'this is a folder, not a file' in main,
    'File/folder icons are rendered by type': "iconMarkup(kind)" in main and "iconMarkup(openFolder ? 'folder-open' : 'folder')" in main,
    'File and folder deletes call runtime capabilities': 'rt.deleteFile(path)' in main and 'rt.deleteDirectory(path)' in main,
    'Shared IDE agent registry exposes delete and create directory tools': all(name in devtools for name in ('tools.delete_file', 'tools.delete_directory', 'tools.create_directory')) and 'agentTools(agentRuntime, log' in main,
    'Folder/ZIP imports support merge and replace modes': "'merge' : 'replace'" not in main and "mode === 'replace'" in main and "mode = 'merge'" in main,
    'Monaco workers use a same-origin HTTP bootstrap, not data URLs': 'monaco-worker-bootstrap.js' in main and 'data:text/javascript' not in main,
    'Browser Runtime workspace boots before optional preview bridge': main.index('BrowserRuntime.create') < main.index('Browser Runtime preview bridge did not become ready'),
    'IDE can fetch authenticated remote Browser configuration without a token-copy prompt': '/api/browser/config' in main and "prompt('Token printed" not in main,
    'Browser UI rejects an HTML fallback when it expects JSON config': 'Expected JSON from' in (ROOT / 'ide' / 'browser.html').read_text() and "content-type" in main,
    'IDE links directly to the Playground and Browser surfaces': 'surface-playground' in html and '/ide/browser.html' in html,
    'IDE toolbar remains horizontally usable when actions exceed desktop width': '@media(min-width:851px){.top-actions{flex:1 1 0;min-width:0;max-width:100%;overflow-x:auto' in html,
    'Playground keeps both surface links visible while actions can scroll': '@media(min-width:901px){.pg-brand,.pg-status,.pg-surfaces{flex:0 0 auto;white-space:nowrap}' in (ROOT / 'playground' / 'index.html').read_text(),
    'All-in-one launcher is available': (ROOT / 'scripts' / 'start-all.mjs').exists() and 'start-all.mjs' in (ROOT / 'package.json').read_text(),
    'All-in-one launcher verifies ports and HTTP readiness instead of trusting stale listeners': all(token in (ROOT / 'scripts' / 'start-all.mjs').read_text() for token in ('assertPortAvailable', 'waitForJson', 'IDE isolated preview setup document', 'IDE Browser configuration')) and (ROOT / 'tests' / 'start_all.py').exists(),
    'All-in-one launcher keeps Browser optional and shuts down core stack cleanly': 'Remote Browser is optional' in (ROOT / 'scripts' / 'start-all.mjs').read_text() and 'setTimeout(() => process.exit(exitCode), 250)' in (ROOT / 'scripts' / 'start-all.mjs').read_text(),
    'Remote Browser status reflects WebSocket authentication instead of early success': "onStatus?.('Connected · authenticated')" in (ROOT / 'src' / 'remote-browser.ts').read_text() and "status.dataset.state = value.startsWith('Connected')" in (ROOT / 'ide' / 'browser.html').read_text(),
    'Remote Browser has complete responsive tabs, address bar, canvas and DevTools styling': all(selector in (ROOT / 'ide' / 'browser.html').read_text() for selector in ('.rb-tabs', '.mb-bar', '.rb-view canvas', '.rb-panel', '.dt-bar', '@media(max-width:700px)')),
    'Remote Browser includes an accessible first-load state and product surface navigation': 'class="browser-loading"' in (ROOT / 'ide' / 'browser.html').read_text() and all(label in (ROOT / 'ide' / 'browser.html').read_text() for label in ('Playground', 'IDE', 'Browser', 'aria-live="polite"')),
}
failed = False
for name, passed in checks.items():
    print(f'{name}: {"PASS" if passed else "FAIL"}', flush=True)
    failed |= not passed
sys.exit(1 if failed else 0)
