import { BrowserRuntime, VivariRuntime, LanguageRuntime, languages, projects, templates, detectProject, miniBrowser, remoteBrowser, PythonServer, previewPython, pythonServers, DevLog, devPanel, watchPreview, agentTools, previewHookForParent, previewDiagnosticsScript } from '../dist/browser.js';

const $ = id => document.getElementById(id);
const starter = {
  'package.json': '{\n  "name": "app",\n  "private": true,\n  "type": "module",\n  "scripts": { "dev": "vite" },\n  "dependencies": { "react": "^19.0.0", "react-dom": "^19.0.0" },\n  "devDependencies": { "vite": "^8.0.0" }\n}\n',
  'index.html': previewHookForParent(location.origin) + '\n<h1>Hello from your browser</h1>\n<button id="count"></button>\n<script type="module" src="/main.js"></script>\n',
  'main.js': "import './style.css';\n\nlet n = 0;\nconst button = document.querySelector('#count');\nconst draw = () => (button.textContent = `Count ${n}`);\nbutton.onclick = () => { n++; draw(); };\ndraw();\n",
  'style.css': 'body { font-family: system-ui; text-align: center; padding: 2rem; }\nbutton { font-size: 1.1rem; padding: .5rem 1.5rem; }\n',
};
const params = new URLSearchParams(location.search);
const name = params.get('t') ?? 'vanilla', lang = languages[name], py = pythonServers[name];
const nativeStarter = Object.hasOwn(templates, name);
const inferredMode = nativeStarter || lang || py ? 'browser' : 'vivari';
let runtimeMode = params.get('runtime') || inferredMode;
if (!['browser', 'vivari'].includes(runtimeMode)) runtimeMode = inferredMode;
const project = runtimeMode === 'browser' && nativeStarter ? { files: templates[name], open: name === 'react' ? 'client.tsx' : name === 'vue' ? 'client.ts' : name === 'typescript' ? 'server.ts' : 'server.js', run: 'npm start' } : py ? { files: { 'app.py': py.sample }, open: 'app.py' } : lang ? { files: { [lang.file]: lang.sample }, open: lang.file } : projects[name] ?? { files: starter, open: 'main.js', run: 'npm run dev' };
$('t').append(...['vanilla', 'typescript', ...Object.keys(projects), ...Object.keys(languages), ...Object.keys(pythonServers)].filter((value, index, list) => list.indexOf(value) === index).map(n => new Option(n, n, false, n === name)));
$('runtime-mode').value = runtimeMode;
$('runtime-mode').onchange = () => { const next = new URLSearchParams(location.search); next.set('t', $('t').value); next.set('runtime', $('runtime-mode').value); location.search = next.toString(); };
$('t').onchange = () => { const next = new URLSearchParams(location.search); next.set('t', $('t').value); if (!next.has('runtime')) next.set('runtime', Object.hasOwn(templates, $('t').value) || languages[$('t').value] || pythonServers[$('t').value] ? 'browser' : 'vivari'); location.search = next.toString(); };
$('workspace-label').textContent = name;
$('project-card-title').textContent = name === 'vanilla' ? 'Browser Runtime starter' : `${name} project`;
$('project-card-kind').textContent = runtimeMode === 'browser' ? 'FIRST-PARTY' : 'VIVARI VM';
$('runtime-label').textContent = runtimeMode === 'browser' ? 'Browser Runtime' : 'Vivari VM';
$('runtime-detail').textContent = runtimeMode === 'browser' ? 'Worker execution · bounded Node compatibility' : 'VM execution · shell and package manager';
try {
  // Use a real same-origin worker script. Data/blob workers have no HTTP base
  // URL, so Monaco's root-relative tsWorker.js fetches fail in WorkerGlobalScope.
  const monacoBaseUrl = new URL('/node_modules/monaco-editor/min/', location.origin).href;
  window.MonacoEnvironment = {
    getWorkerUrl() { return new URL('/ide/monaco-worker-bootstrap.js', location.origin).href; },
  };
  require.config({ paths: { vs: new URL('vs', monacoBaseUrl).href.replace(/\/$/, '') } });
  const monaco = await new Promise(ok => require(['vs/editor/editor.main'], () => ok(window.monaco)));
  const ts = monaco.languages.typescript;
  for (const d of [ts.typescriptDefaults, ts.javascriptDefaults]) {
    d.setCompilerOptions({ jsx: ts.JsxEmit.ReactJSX, allowJs: true, allowNonTsExtensions: true });
    d.setDiagnosticsOptions({ noSemanticValidation: true });
  }
  const editor = window.editor = monaco.editor.create($('editor'), { theme: 'vs-dark', automaticLayout: true, minimap: { enabled: false }, fontSize: 13 });
  let previewPortText = '';
  let previewOrigin = '';
  let previewAvailable = false;
  let previewError = '';
  try {
    const previewResponse = await fetch('/preview-port', { cache: 'no-store' });
    if (!previewResponse.ok) throw new Error(`IDE preview host returned HTTP ${previewResponse.status}`);
    previewPortText = (await previewResponse.text()).trim();
    if (!/^\d+$/.test(previewPortText)) throw new Error('IDE preview server did not provide a valid preview port');
    previewOrigin = `${location.protocol}//${location.hostname}:${previewPortText}`;
  } catch (error) { previewError = error instanceof Error ? error.message : String(error); }

  let browserSetupFrame, browserSession = '', bootedVivari, rt;
  const log = new DevLog({ maxEntries: 10_000 });
  if (runtimeMode === 'browser') {
    // Create the editable workspace first. The preview Service Worker is an
    // optional capability and must never prevent the IDE/runtime from booting.
    rt = window.rt = await BrowserRuntime.create({ workspaceId: `ide:${name}`, maxProcesses: 8, maxOutputChars: 1_000_000, timeoutMs: 120_000, npmTimeoutMs: 180_000 });
    const restored = await rt.load('autosave').catch(() => false);
    if (!restored || !(await rt.list()).length) {
      if (nativeStarter) rt.bootstrap(name);
      else for (const [path, text] of Object.entries(project.files)) await rt.writeFile(path, text);
      await rt.save('autosave').catch(() => {});
    }

    if (previewOrigin) {
      try {
        browserSession = crypto.randomUUID();
        browserSetupFrame = document.createElement('iframe'); browserSetupFrame.hidden = true;
        browserSetupFrame.title = 'Isolated Browser Runtime preview bridge';
        browserSetupFrame.src = `${previewOrigin}/__browser-runtime-setup.html?session=${encodeURIComponent(browserSession)}&parent=${encodeURIComponent(location.origin)}`;
        document.body.append(browserSetupFrame);
        await new Promise((resolve, reject) => {
          const cleanup = () => { clearTimeout(timeout); removeEventListener('message', onMessage); };
          const timeout = setTimeout(() => { cleanup(); reject(new Error('Browser Runtime preview bridge did not become ready. Check Service Worker support on the preview origin.')); }, 12000);
          const onMessage = event => {
            if (event.origin !== previewOrigin || event.source !== browserSetupFrame.contentWindow || event.data?.session !== browserSession) return;
            if (event.data.type === 'browser-runtime-preview-ready') { cleanup(); resolve(true); }
            if (event.data.type === 'browser-runtime-preview-error') { cleanup(); reject(new Error(event.data.message || 'preview bridge failed')); }
          };
          addEventListener('message', onMessage);
        });
        previewAvailable = true;
      } catch (error) {
        browserSetupFrame?.remove(); browserSetupFrame = undefined;
        previewError = error instanceof Error ? error.message : String(error);
      }
    }
  } else {
    if (!previewOrigin) throw new Error(`Vivari VM needs its preview host: ${previewError || 'preview port is unavailable'}`);
    const { Vivari } = await import('/vivari/node_modules/@vivari/core/dist/index.js');
    let bridgeTimer, cancelPreviewBridgeWait = () => {};
    const previewBridgeReady = new Promise((resolve, reject) => {
      const onBridgeMessage = event => {
        if (event.origin !== previewOrigin) return;
        if (event.data?.type === 'vv-bridge-ready') { cleanup(); resolve(true); }
        if (event.data?.type === 'vv-bridge-error') { cleanup(); reject(new Error(`Vivari preview bridge failed: ${event.data.message || 'service worker did not take control'}`)); }
      };
      const cleanup = () => { clearTimeout(bridgeTimer); removeEventListener('message', onBridgeMessage); };
      cancelPreviewBridgeWait = cleanup;
      addEventListener('message', onBridgeMessage);
      bridgeTimer = setTimeout(() => { cleanup(); reject(new Error('Vivari preview bridge did not become ready. Check the preview-origin service worker and /sw.js response.')); }, 16000);
    });
    const vivariBoot = Vivari.boot({ previewOrigin });
    try { [bootedVivari] = await Promise.all([vivariBoot, previewBridgeReady]); }
    catch (error) { cancelPreviewBridgeWait(); void vivariBoot.then(vm => vm.teardown()).catch(() => {}); throw error; }
    cancelPreviewBridgeWait();
    rt = window.rt = new VivariRuntime(bootedVivari, '/apps/' + name, { onDiagnostic: event => log.add(event.source, event.level, event.message, Date.now(), { category: event.category, details: event.details }) });
    for (const [path, text] of Object.entries(project.files)) await rt.writeFile(path, text);
  }

  let current, timer, loading = false;
  const collapsedFolders = new Set();
  const save = async () => { clearTimeout(timer); if (!current) return; await rt.writeFile(current, editor.getValue()); if (runtimeMode === 'browser') await rt.save('autosave').catch(error => log?.add('workspace', 'warn', `Autosave snapshot unavailable: ${String(error)}`)); $('editor-state').textContent = 'Saved'; $('workspace-revision').textContent = runtimeMode === 'browser' ? 'Snapshot saved' : 'Workspace saved'; };
  const open = async path => {
    if (typeof rt.listTree === 'function') {
      const tree = await rt.listTree();
      if (tree.directories.includes(path)) throw new Error(`Cannot open \"${path}\": this is a folder, not a file. Expand the folder to choose a source file.`);
      if (!tree.files.includes(path)) throw new Error(`Cannot open \"${path}\": it is not present in the workspace file list.`);
    }
    await save();
    const text = await rt.readText(path), uri = monaco.Uri.file('/' + path);
    const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(text, /\.(vue|svelte)$/.test(path) ? 'html' : undefined, uri);
    loading = true; if (model.getValue() !== text) model.setValue(text); loading = false;
    current = path; editor.setModel(model); $('name').textContent = path; $('delete-current').disabled = false; $('editor-state').textContent = 'Saved'; void refresh();
  };
  let shown = '';
  const iconMarkup = kind => {
    const paths = {
      folder: '<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2h6a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H6a2.5 2.5 0 0 1-2.5-2.5z"/>',
      'folder-open': '<path d="M3 8a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v1H7a2 2 0 0 0-1.9 1.4L3 19z"/><path d="M7 11h14l-2.2 7.3a2 2 0 0 1-1.9 1.4H4.2a1.2 1.2 0 0 1-1.1-1.6l2-6A2 2 0 0 1 7 11z"/>',
      js: '<path d="M6 3.5h8l4 4V20H6z"/><path d="M14 3.5V8h4M9 15c0 1.5 3 1.5 3 0s-3-1.5-3-3m6 0v4"/>',
      react: '<path d="M12 12c4.8-5.3 9-2.9 9 0s-4.2 5.3-9 0-9-2.9-9 0 4.2 5.3 9 0z"/><ellipse cx="12" cy="12" rx="3" ry="9" transform="rotate(60 12 12)"/><circle cx="12" cy="12" r="1"/>',
      style: '<path d="M5 4h14v16H5zM8 8h8M8 12h5M8 16h8"/>',
      html: '<path d="M5 4h14l-1.3 15L12 21l-5.7-2z"/><path d="M8 8h8l-.4 3H9l.3 3h6l-.4 3-2.9 1-2.8-1-.2-2"/>',
      json: '<path d="M8 4C6 4 6 6 6 8s-1 3-3 4c2 1 3 2 3 4s0 4 2 4M16 4c2 0 2 2 2 4s1 3 3 4c-2 1-3 2-3 4s0 4-2 4"/><path d="M11 9v6m2-6v6"/>',
      md: '<path d="M4 5h16v14H4zM7 15V9l3 3 3-3v6m2-2 2 2 2-2"/>',
      image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m4 17 5-5 4 4 3-3 4 4"/>',
      file: '<path d="M6 3.5h8l4 4V20H6z"/><path d="M14 3.5V8h4"/>'
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[kind] || paths.file}</svg>`;
  };
  const fileKind = path => {
    const ext = path.split('.').pop().toLowerCase();
    if (['jsx','tsx'].includes(ext)) return 'react';
    if (['js','mjs','cjs','ts','py','rb','lua','rs','go'].includes(ext)) return 'js';
    if (['css','scss','sass','less'].includes(ext)) return 'style';
    if (['html','htm','xml','svg'].includes(ext)) return 'html';
    if (['json','jsonc'].includes(ext)) return 'json';
    if (['md','mdx','txt'].includes(ext)) return 'md';
    if (['png','jpg','jpeg','webp','gif','ico'].includes(ext)) return 'image';
    return 'file';
  };
  const makeTreeAction = (label, svg, className, handler) => {
    const button = document.createElement('button'); button.className = `icon-btn ${className || ''}`; button.type = 'button'; button.title = label; button.setAttribute('aria-label', label); button.innerHTML = svg; button.onclick = event => { event.stopPropagation(); Promise.resolve().then(handler).catch(error => { log.add('workspace', 'error', error instanceof Error ? error.message : String(error)); alert(error instanceof Error ? error.message : String(error)); }); }; return button;
  };
  const deleteWorkspacePath = async (path, directory = false, requireConfirmation = true) => {
    const label = directory ? `folder "${path}" and everything inside it` : `file "${path}"`;
    if (requireConfirmation && !confirm(`Delete ${label}? This cannot be undone.`)) return false;
    await save();
    if (directory) await rt.deleteDirectory(path); else await rt.deleteFile(path);
    const prefix = path + '/';
    for (const model of monaco.editor.getModels()) {
      const modelPath = model.uri.path.replace(/^\//, '');
      if (modelPath === path || (directory && modelPath.startsWith(prefix))) model.dispose();
    }
    if (current === path || (directory && current?.startsWith(prefix))) {
      current = undefined; editor.setModel(null); $('name').textContent = 'No file open'; $('delete-current').disabled = true;
    }
    log.add('workspace', 'warn', `Deleted ${label}`);
    shown = ''; await refresh();
    if (!current) { const next = await rt.list(); if (next.length) await open(next[0]); }
    return true;
  };
  const refresh = async () => {
    const tree = await rt.listTree(), files = tree.files, directories = tree.directories;
    const key = files.join('\n') + '|' + directories.join('\n') + '|' + current + '|' + [...collapsedFolders].sort().join('|');
    if (key === shown) return;
    shown = key;
    const root = { dirs: new Map(), files: [] };
    const ensureDirectory = path => {
      const parts = path.split('/').filter(Boolean); let node = root, prefix = '';
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part;
        if (!node.dirs.has(part)) node.dirs.set(part, { path: prefix, dirs: new Map(), files: [] });
        node = node.dirs.get(part);
      }
      return node;
    };
    for (const path of directories) ensureDirectory(path);
    for (const path of files) {
      const parts = path.split('/').filter(Boolean);
      const parent = parts.length > 1 ? ensureDirectory(parts.slice(0, -1).join('/')) : root;
      parent.files.push({ name: parts.at(-1), path });
    }
    const fragment = document.createDocumentFragment();
    const renderNode = (node, depth = 0) => {
      const dirs = [...node.dirs.values()].sort((a,b) => a.path.split('/').at(-1).localeCompare(b.path.split('/').at(-1)));
      for (const dir of dirs) {
        const openFolder = !collapsedFolders.has(dir.path);
        const row = document.createElement('div'); row.className = 'tree-row folder'; row.style.paddingLeft = `${7 + depth * 14}px`; row.title = dir.path;
        const chevron = document.createElement('span'); chevron.className = `chevron ${openFolder ? 'open' : ''}`; chevron.textContent = '▶';
        const icon = document.createElement('span'); icon.className = 'tree-icon folder-icon'; icon.innerHTML = iconMarkup(openFolder ? 'folder-open' : 'folder');
        const name = document.createElement('span'); name.className = 'tree-name'; name.textContent = dir.path.split('/').at(-1);
        row.append(chevron, icon, name);
        const actions = document.createElement('span'); actions.className = 'tree-actions';
        actions.append(makeTreeAction('Delete folder', '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>', 'delete', () => deleteWorkspacePath(dir.path, true)));
        row.append(actions); row.onclick = () => { if (openFolder) collapsedFolders.add(dir.path); else collapsedFolders.delete(dir.path); shown = ''; refresh(); };
        fragment.append(row);
        if (openFolder) renderNode(dir, depth + 1);
      }
      for (const file of node.files.sort((a,b) => a.name.localeCompare(b.name))) {
        const kind = fileKind(file.path), row = document.createElement('div'); row.className = `tree-row file ${file.path === current ? 'active' : ''}`; row.style.paddingLeft = `${22 + depth * 14}px`; row.title = file.path;
        const icon = document.createElement('span'); icon.className = `tree-icon file-${kind}`; icon.innerHTML = iconMarkup(kind);
        const name = document.createElement('span'); name.className = 'tree-name'; name.textContent = file.name;
        row.append(icon, name);
        const actions = document.createElement('span'); actions.className = 'tree-actions';
        actions.append(makeTreeAction('Delete file', '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>', 'delete', () => deleteWorkspacePath(file.path, false)));
        row.append(actions); row.onclick = () => { void open(file.path).catch(error => { log.add('editor', 'error', error instanceof Error ? error.message : String(error)); alert(error instanceof Error ? error.message : String(error)); }); }; fragment.append(row);
      }
    };
    renderNode(root);
    $('files').replaceChildren(fragment);
    $('file-count').textContent = `${files.length} ${files.length === 1 ? 'file' : 'files'} · ${directories.length} ${directories.length === 1 ? 'folder' : 'folders'}`;
    $('project-files-status').textContent = `${files.length} files indexed`;
    $('workspace-revision').textContent = `${runtimeMode === 'browser' ? 'Browser snapshot' : 'VM workspace'} · ${files.length} files`;
    if (!files.length && !directories.length) { const empty = document.createElement('div'); empty.className = 'tree-empty'; empty.textContent = 'No project files yet. Upload a folder or create a file to get started.'; $('files').append(empty); }
  };
  editor.onDidChangeModelContent(() => { if (!loading) { $('editor-state').textContent = 'Unsaved'; clearTimeout(timer); timer = setTimeout(() => save().catch(error => log.add('editor', 'error', String(error))), 400); } });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, save);
  $('new').onclick = async () => { try { const path = prompt('New file path (e.g. src/App.jsx)'); if (path) { await rt.writeFile(path, ''); collapsedFolders.delete(path.split('/').slice(0,-1).join('/')); shown = ''; await open(path); } } catch (error) { log.add('workspace', 'error', String(error)); alert(String(error)); } };
  $('new-folder').onclick = async () => { try { const path = prompt('New folder path (e.g. src/components)'); if (path) { await rt.createDirectory(path); collapsedFolders.delete(path); shown = ''; await refresh(); } } catch (error) { log.add('workspace', 'error', String(error)); alert(String(error)); } };
  $('collapse-all').onclick = async () => { const tree = await rt.listTree(); for (const dir of tree.directories) collapsedFolders.add(dir); shown = ''; await refresh(); };
  $('delete-current').onclick = () => { if (current) void deleteWorkspacePath(current, false).catch(error => { log.add('workspace', 'error', String(error)); alert(String(error)); }); };

  const term = window.term = new Terminal({ convertEol: true, fontSize: 13, cursorBlink: true, theme: { background: '#0d1117' } });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit); term.open($('terminal')); fit.fit();
  if (runtimeMode === 'browser' && !previewAvailable) log.add('preview', 'warn', `Browser Runtime is ready, but its preview bridge is unavailable: ${previewError || 'preview host did not connect'}`);
  watchPreview(log, $('view'), { origin: previewOrigin || undefined, session: runtimeMode === 'browser' && browserSession ? browserSession : undefined });
  devPanel($('devpanel'), log);
  const showConsolePanel = panel => { $('terminal').hidden = panel !== 'terminal'; $('devpanel').hidden = panel !== 'diagnostics'; $('agent-panel').hidden = panel !== 'agent'; $('dev').classList.toggle('active', panel === 'diagnostics'); $('terminal-tab').classList.toggle('active', panel === 'terminal'); $('agent-tab').classList.toggle('active', panel === 'agent'); if (panel === 'terminal') fit.fit(); };
  $('dev').onclick = () => showConsolePanel('diagnostics');
  $('terminal-tab').onclick = () => showConsolePanel('terminal');
  $('agent-tab').onclick = () => showConsolePanel('agent');

  // Uploads arrive over the local HTTP API, then cross this bridge into the
  // browser-owned Vivari filesystem. The IDE runtime remains the filesystem owner.
  const bytesToBase64 = bytes => {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return btoa(binary);
  };
  const base64ToBytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const uploadAbort = new AbortController();
  let uploadToken = '';
  try {
    const response = await fetch('/api/upload/config', { cache: 'no-store' });
    if (!response.ok) throw new Error(`upload API configuration returned HTTP ${response.status}`);
    uploadToken = (await response.json()).token;
  } catch (error) { log.add('upload', 'error', `Upload API unavailable: ${String(error)}`); }

  const submitUpload = async (files, mode = 'merge') => {
    if (!uploadToken) throw new Error('upload API is unavailable');
    const response = await fetch('/api/upload', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Token': uploadToken },
      body: JSON.stringify({ project: name, files, mode }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error(result.error || `upload failed with HTTP ${response.status}`);
    log.add('upload', 'log', `${mode === 'replace' ? `Replaced project source (${result.removedFiles || 0} old files removed). ` : `Merged upload (${result.overwrittenFiles || 0} existing paths overwritten). `}Wrote ${result.filesWritten} file(s), ${result.bytesWritten} bytes into /apps/${name}`);
    await refresh();
    return result;
  };

  const uploadBridge = async () => {
    if (!uploadToken) return;
    while (!uploadAbort.signal.aborted) {
      try {
        const response = await fetch(`/api/upload/next?project=${encodeURIComponent(name)}`, {
          headers: { 'X-Upload-Token': uploadToken }, cache: 'no-store', signal: uploadAbort.signal,
        });
        if (response.status === 204) continue;
        if (!response.ok) throw new Error(`upload queue returned HTTP ${response.status}`);
        const job = await response.json();
        let filesWritten = 0, bytesWritten = 0, removedFiles = 0, overwrittenFiles = 0, errorText = '';
        try {
          const existingBefore = await rt.list();
          const incomingPaths = new Set(job.files.map(file => file.path));
          overwrittenFiles = job.mode === 'replace' ? 0 : job.files.filter(file => existingBefore.includes(file.path)).length;
          if (job.mode === 'replace') {
            const existing = existingBefore;
            const beforeTree = await rt.listTree();
            for (let i = 0; i < existing.length; i += 50) await Promise.all(existing.slice(i, i + 50).map(path => rt.deleteFile(path)));
            const deepestFirst = [...beforeTree.directories].sort((a, b) => b.split('/').length - a.split('/').length);
            for (const path of deepestFirst) {
              try { await rt.deleteDirectory(path, false); }
              catch (error) { if (!['ENOTEMPTY', 'EEXIST'].includes(error?.code)) throw error; }
            }
            removedFiles = existing.length;
            for (const model of monaco.editor.getModels()) {
              const modelPath = model.uri.path.replace(/^\//, '');
              if (existing.includes(modelPath) && !incomingPaths.has(modelPath)) model.dispose();
            }
            if (current && !incomingPaths.has(current)) {
              current = undefined; editor.setModel(null); $('name').textContent = 'No file open'; $('delete-current').disabled = true;
            }
          }
          for (const file of job.files) {
            const bytes = base64ToBytes(file.data);
            await rt.writeFile(file.path, bytes);
            filesWritten++; bytesWritten += bytes.byteLength;
            if (current === file.path) {
              const model = monaco.editor.getModel(monaco.Uri.file('/' + file.path));
              if (model) { loading = true; model.setValue(await rt.readText(file.path)); loading = false; }
            }
          }
          shown = ''; await refresh();
          if (!current && job.files[0]) await open(job.files[0].path);
        } catch (error) { loading = false; errorText = error instanceof Error ? error.message : String(error); }
        await fetch('/api/upload/complete', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Token': uploadToken },
          body: JSON.stringify({ id: job.id, ok: !errorText, filesWritten, bytesWritten, removedFiles, overwrittenFiles, mode: job.mode || 'merge', ...(errorText ? { error: errorText } : {}) }),
          signal: uploadAbort.signal,
        });
      } catch (error) {
        if (uploadAbort.signal.aborted) break;
        log.add('upload', 'error', `Upload bridge: ${error instanceof Error ? error.message : String(error)}`);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  };
  void uploadBridge();

  const uploadFromPicker = async input => {
    const selected = Array.from(input.files ?? []);
    input.value = '';
    if (!selected.length) return;
    const ignored = selected.filter(file => /(^|[\/])(node_modules|\.git|\.vivari)([\/]|$)/.test(file.webkitRelativePath || file.name));
    let entries = selected.filter(file => !ignored.includes(file)).map(file => ({ file, path: file.webkitRelativePath || file.name }));
    // Directory pickers include the selected folder as their first path segment;
    // strip that one common wrapper so package.json lands at the project root.
    const firstSegments = entries.map(x => x.path.split('/')[0]);
    if (entries.length && entries.every(x => x.path.includes('/') && firstSegments.every(part => part === firstSegments[0]))) {
      entries = entries.map(x => ({ ...x, path: x.path.slice(firstSegments[0].length + 1) }));
    }
    const isProjectImport = input.id === 'upload-folder-input' || entries.some(entry => entry.path.toLowerCase().endsWith('.zip'));
    const mode = isProjectImport && confirm('Replace the current project source files with this import? Existing source files will be removed; node_modules and protected runtime data will be preserved.\n\nChoose Cancel to merge the files instead.') ? 'replace' : 'merge';
    try {
      $('status').textContent = `Preparing ${entries.length} file(s)…`;
      const files = [];
      let total = 0;
      for (const { file, path } of entries) {
        total += file.size;
        if (total > 32 * 1024 * 1024) throw new Error('upload exceeds the 32 MiB total limit');
        if (file.size > 8 * 1024 * 1024) throw new Error(`${path} exceeds the 8 MiB per-file limit`);
        files.push({ path, data: bytesToBase64(new Uint8Array(await file.arrayBuffer())), type: file.type || 'application/octet-stream' });
      }
      $('status').textContent = `Uploading ${files.length} file(s)…`;
      const result = await submitUpload(files, mode);
      $('status').textContent = `${mode === 'replace' ? 'Project replaced' : 'Upload complete'} · ${result.filesWritten} files`;
      if (current) {
        const updated = entries.find(x => x.path === current);
        if (updated) { loading = true; editor.setValue(await rt.readText(current)); loading = false; }
      }
      if (ignored.length) log.add('upload', 'warn', `Skipped ${ignored.length} file(s) from node_modules/.git/.vivari`);
    } catch (error) {
      loading = false; $('status').textContent = 'Upload failed';
      log.add('upload', 'error', error instanceof Error ? error.message : String(error));
      alert(error instanceof Error ? error.message : String(error));
    }
  };
  $('upload-files').onclick = () => $('upload-files-input').click();
  $('upload-folder').onclick = () => $('upload-folder-input').click();
  $('upload-files-input').onchange = event => { void uploadFromPicker(event.currentTarget); };
  $('upload-folder-input').onchange = event => { void uploadFromPicker(event.currentTarget); };
  const terminalOutput = d => {
    term.write(d);
    const line = d.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim();
    if (line && runtimeMode !== 'vivari') log.add('terminal', /\b(error|failed|ERR!)/i.test(line) ? 'error' : 'log', line);
  };
  let shell;
  if (runtimeMode === 'vivari') {
    shell = await rt.shell(term.cols, term.rows, terminalOutput);
  } else {
    let inputLine = '', commandProcess;
    const prompt = () => term.write('\r\n$ ');
    const executeBrowserCommand = async line => {
      const tokens = line.match(/"[^"\n]*"|'[^'\n]*'|[^\s]+/g) ?? [];
      const args = tokens.map(value => value.replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, a, b) => a ?? b));
      if (!args.length) return prompt();
      if (args[0] === 'help') { terminalOutput('Browser Runtime commands: help, pwd, ls, cat, echo, mkdir, touch, node <file>, npm install, npm start, npm test, clear.\r\nPipes, shell expansion, native commands and arbitrary OS processes are not available in Browser Runtime.\r\n'); return prompt(); }
      if (args.some(value => ['&&',';','|','>','>>','&'].includes(value))) { terminalOutput('Unsupported shell syntax. Run one command at a time. Type help for supported commands.\r\n'); return prompt(); }
      if (args[0] === 'clear') { term.clear(); return prompt(); }
      commandProcess = rt.exec(args[0], args.slice(1), { timeoutMs: 120_000 });
      commandProcess.stdout.subscribe(terminalOutput); commandProcess.stderr.subscribe(terminalOutput);
      const result = await commandProcess.wait(); commandProcess = undefined;
      terminalOutput(`\r\n[${result.status}${result.exitCode === null ? '' : ` · exit ${result.exitCode}`} ]\r\n`);
      prompt();
    };
    shell = {
      send(data) {
        for (const char of data) {
          if (char === '\x03') { commandProcess?.kill(); commandProcess = undefined; inputLine = ''; terminalOutput('^C\r\n'); prompt(); }
          else if (char === '\r' || char === '\n') { const line = inputLine; inputLine = ''; void executeBrowserCommand(line).catch(error => { terminalOutput(`${error}\r\n`); prompt(); }); }
          else if (char === '\x7f' || char === '\b') { if (inputLine.length) { inputLine = inputLine.slice(0, -1); term.write('\b \b'); } }
          else if (char >= ' ' && char <= '~') { inputLine += char; term.write(char); }
        }
      },
      resize() {},
    };
    terminalOutput('Browser Runtime · bounded command runner. Type help for supported commands.\r\n$ ');
  }
  term.attachCustomKeyEventHandler(event => {
    if (event.type !== 'keydown') return true;
    const key = event.key.toLowerCase(), modifier = event.ctrlKey || event.metaKey;
    const copy = modifier && (key === 'insert' || (key === 'c' && (term.hasSelection() || event.shiftKey)));
    const paste = (modifier && key === 'v') || (event.shiftKey && key === 'insert');
    if (copy) {
      event.preventDefault();
      const selection = term.getSelection();
      if (selection) navigator.clipboard?.writeText(selection).catch(error => log.add('terminal', 'error', `Clipboard copy failed: ${String(error)}`));
      return false;
    }
    if (paste) {
      event.preventDefault();
      navigator.clipboard?.readText().then(text => { if (text) term.paste(text); }).catch(error => log.add('terminal', 'error', `Clipboard paste failed: ${String(error)}`));
      return false;
    }
    return true; // Ctrl/Cmd+C with no selection remains the terminal interrupt.
  });
  const agentRuntime = {
    list: rt.list.bind(rt), listTree: rt.listTree.bind(rt), readText: rt.readText.bind(rt),
    writeFile: rt.writeFile.bind(rt), deleteFile: rt.deleteFile.bind(rt), deleteDirectory: rt.deleteDirectory.bind(rt),
    createDirectory: rt.createDirectory.bind(rt), exec: rt.exec.bind(rt), request: rt.request.bind(rt),
    inspect: rt.inspect.bind(rt), capabilities: rt.capabilities,
    save: typeof rt.save === 'function' ? rt.save.bind(rt) : undefined,
    onWorkspaceChange: async () => {
      const paths = await rt.list();
      if (current && !paths.includes(current)) {
        const model = monaco.editor.getModel(monaco.Uri.file('/' + current));
        model?.dispose(); current = undefined; editor.setModel(null);
        $('name').textContent = 'No file open'; $('delete-current').disabled = true;
      } else if (current) {
        const model = monaco.editor.getModel(monaco.Uri.file('/' + current));
        if (model) { const latest = await rt.readText(current); if (model.getValue() !== latest) { loading = true; model.setValue(latest); loading = false; } }
      }
      shown = ''; await refresh();
    },
  };
  window.agent = agentTools(agentRuntime, log, {
    upload_files: ['Upload files into the active project. Matching paths are overwritten. Optional mode="replace" removes existing project source files first while preserving node_modules and protected runtime data.', { files: 'files', 'mode?': 'string' }, async a => {
      const files = a.files.map(file => ({ path: file.path, data: file.contentBase64 ?? bytesToBase64(new TextEncoder().encode(file.content)) }));
      return submitUpload(files, a.mode || 'merge');
    }],
    python_request: ['Request the running Flask, FastAPI or Django app', { path: 'string', 'method?': 'string', 'body?': 'string' }, a => server ? server.request(a.path, a) : Promise.reject(new Error('press Run first'))],
    python_api_request: ['Call the active full-stack project FastAPI sidecar. Only /api/* paths are available.', { path: 'string', 'method?': 'string', 'body?': 'string' }, async a => { if (!apiServer) throw new Error('No FastAPI sidecar is running. Press Run in a project containing backend/main.py.'); if (typeof a.path !== 'string' || !a.path.startsWith('/api/')) throw new Error('Only /api/* paths are allowed'); const result = await apiServer.request(a.path, { method: a.method || 'GET', body: typeof a.body === 'string' ? a.body : a.body ? JSON.stringify(a.body) : '', headers: { 'content-type': 'application/json' } }); log.add('python-api', result.status >= 400 ? 'error' : 'log', `${a.method || 'GET'} ${result.status} ${a.path}`); return result; }],
    editor_problems: ['Syntax problems in open files and editor models', {}, () => monaco.editor.getModelMarkers({}).map(x => ({ file: x.resource.path, line: x.startLineNumber, column: x.startColumn, severity: x.severity, message: x.message }))],
    project_analysis: ['Run Runtime Intelligence against the active workspace. This is static and read-only; it does not execute project files.', {}, async () => detectProject(rt)],
    capability_report: ['Report active runtime mode, supported capabilities, processes and open ports.', {}, () => ({ mode: runtimeMode, capabilities: rt.capabilities ?? [], state: rt.inspect(), pythonApi: !!apiServer })],
    save_checkpoint: ['Save the current editor and, when supported, a named runtime workspace snapshot.', { 'name?': 'string' }, async a => {
      await save();
      const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim() : 'operator-checkpoint';
      if (typeof rt.save !== 'function') return { editorSaved: true, snapshotSaved: false, supported: false, name, reason: 'The active runtime does not expose workspace snapshots.' };
      await rt.save(name);
      return { editorSaved: true, snapshotSaved: true, supported: true, name };
    }],
  });
  const renderAgentTools = () => {
    const definitions = window.agent.definitions || [];
    $('agent-panel').innerHTML = '<div class=\"agent-tools-head\"><strong>Available agent tools</strong><span>' + definitions.length + ' tools · same workspace as operator</span></div><div class=\"agent-tools-list\"></div>';
    const list = $('agent-panel').querySelector('.agent-tools-list');
    for (const tool of definitions) {
      const card = document.createElement('article'); card.className = 'agent-tool-card';
      const name = document.createElement('strong'); name.textContent = tool.name;
      const description = document.createElement('p'); description.textContent = tool.description;
      const schema = document.createElement('code'); schema.textContent = Object.keys(tool.input_schema?.properties || {}).join(', ') || 'No arguments';
      const run = document.createElement('button'); run.type = 'button'; run.className = 'tool-run'; run.textContent = 'Run as operator'; run.onclick = () => openAgentRunner(tool.name);
      card.append(name, description, schema, run); list.append(card);
    }
  };
  renderAgentTools();
  let activeAgentTool = '';
  const openAgentRunner = name => { activeAgentTool = name; $('agent-runner-title').textContent = `Run tool · ${name}`; $('agent-runner-input').value = '{}'; $('agent-runner-output').textContent = 'Ready. Supply JSON arguments and execute.'; $('agent-runner-dialog').classList.add('open'); $('agent-runner-input').focus(); };
  $('agent-runner-close').onclick = () => $('agent-runner-dialog').classList.remove('open');
  $('agent-runner-execute').onclick = async () => {
    $('agent-runner-execute').disabled = true; $('agent-runner-output').textContent = 'Executing…';
    try { const args = JSON.parse($('agent-runner-input').value || '{}'); const result = await window.agent.call(activeAgentTool, args); const serialized = JSON.stringify(result, null, 2); $('agent-runner-output').textContent = serialized ?? String(result); log.add('operator-tool', 'log', `${activeAgentTool} completed`); }
    catch (error) { $('agent-runner-output').textContent = error instanceof Error ? error.stack || error.message : String(error); log.add('operator-tool', 'error', String(error)); }
    finally { $('agent-runner-execute').disabled = false; }
  };
  $('agent-runner-copy').onclick = () => navigator.clipboard?.writeText($('agent-runner-output').textContent).catch(error => log.add('operator-tool', 'warn', String(error)));
  const searchWorkspace = async query => {
    const list = $('workspace-search-results'); list.replaceChildren();
    if (!query.trim()) return;
    const paths = (await rt.list()).filter(path => !/(^|\/)(node_modules|\.git|\.vivari|dist|build|coverage)(\/|$)/.test(path));
    const matches = []; let bytes = 0, inspected = 0;
    for (const path of paths) {
      if (inspected >= 120 || bytes >= 2 * 1024 * 1024 || matches.length >= 80) break;
      if (/\.(?:png|jpe?g|gif|webp|ico|wasm|zip|pdf|woff2?|ttf|mp4|mp3)$/i.test(path)) continue;
      let content; try { content = await rt.readText(path); } catch { continue; }
      inspected++; bytes += new TextEncoder().encode(content).byteLength;
      const lines = content.split(/\r?\n/); for (let index=0; index<lines.length; index++) if (lines[index].toLowerCase().includes(query.toLowerCase())) { matches.push({path,line:index+1,text:lines[index].trim().slice(0,220)}); if (matches.length>=80) break; }
    }
    if (!matches.length) { const empty=document.createElement('div'); empty.className='command-item'; empty.textContent=`No matches in ${inspected} inspected files.`; list.append(empty); return; }
    for (const match of matches) { const button=document.createElement('button'); button.className='command-item'; const path=document.createElement('strong'); path.textContent=`${match.path}:${match.line}`; const snippet=document.createElement('small'); snippet.textContent=match.text; button.append(path,snippet); button.onclick=async()=>{ $('workspace-search-dialog').classList.remove('open'); await open(match.path); const model=editor.getModel(); if(model){ const position={lineNumber:match.line,column:1}; editor.setPosition(position); editor.revealPositionInCenter(position); editor.focus(); } }; list.append(button); }
  };
  let searchTimer;
  const openWorkspaceSearch = () => { $('workspace-search-dialog').classList.add('open'); $('workspace-search-input').value=''; $('workspace-search-results').replaceChildren(); $('workspace-search-input').focus(); };
  $('search-workspace').onclick = openWorkspaceSearch; $('workspace-search-close').onclick = () => $('workspace-search-dialog').classList.remove('open');
  $('workspace-search-input').oninput = () => { clearTimeout(searchTimer); const query=$('workspace-search-input').value; searchTimer=setTimeout(()=>searchWorkspace(query).catch(error=>log.add('search','error',String(error))),250); };
  $('save-checkpoint').onclick = async () => {
    try {
      const label = prompt('Checkpoint name', 'checkpoint-' + new Date().toISOString().replace(/[:.]/g, '-'));
      if (!label) return;
      await save();
      if (typeof rt.save === 'function') {
        await rt.save(label);
        log.add('workspace', 'log', `Workspace checkpoint saved: ${label}`);
        $('status').textContent = `Checkpoint saved · ${label}`;
      } else {
        log.add('workspace', 'warn', `Editor saved; ${runtimeMode} does not support workspace snapshots.`);
        $('status').textContent = `Editor saved · snapshot unsupported in ${runtimeMode}`;
      }
    } catch (error) { log.add('workspace', 'error', String(error)); alert(String(error)); }
  };
  const scanWorkspace = async () => {
    $('intelligence-dialog').classList.add('open'); $('intelligence-summary').textContent = 'Inspecting workspace evidence without executing project code…'; $('project-analysis').replaceChildren();
    try {
      const analysis = await detectProject(rt);
      const summaries = [];
      for (const root of analysis.roots || []) {
        for (const framework of root.frameworks || []) summaries.push({ root: root.path, kind: 'Framework', item: framework });
        for (const tool of root.buildTools || []) summaries.push({ root: root.path, kind: 'Build tool', item: tool });
        for (const manager of root.packageManagers || []) summaries.push({ root: root.path, kind: 'Package manager', item: manager });
      }
      $('intelligence-summary').textContent = `${analysis.roots?.length || 0} project root(s) · ${analysis.filesInspected || 0} file(s) inspected · ${analysis.warnings?.length || 0} warning(s). Detection is not execution verification.`;
      const list = $('project-analysis');
      if (!summaries.length) { const empty = document.createElement('p'); empty.textContent = 'No supported framework or tool evidence was found. This is not proof that the workspace is empty.'; list.append(empty); }
      for (const row of summaries) {
        const card = document.createElement('article'); card.className = 'intelligence-item';
        const title = document.createElement('strong'); title.textContent = `${row.kind}: ${row.item.name || row.item.id || 'Unknown'}`;
        const detail = document.createElement('small'); detail.textContent = `${row.root} · ${row.item.qualification || row.item.source || 'evidence'} · confidence ${row.item.confidence ?? 'n/a'}`;
        card.append(title, detail); list.append(card);
      }
      for (const warning of analysis.warnings || []) { const row = document.createElement('article'); row.className = 'intelligence-item'; row.textContent = `Warning: ${warning}`; list.append(row); }
    } catch (error) { $('intelligence-summary').textContent = `Scan failed: ${error instanceof Error ? error.message : String(error)}`; }
  };
  $('scan-project').onclick = $('scan-project-side').onclick = scanWorkspace;
  $('intelligence-close').onclick = () => $('intelligence-dialog').classList.remove('open');
  const commandEntries = [
    ['Run project', () => $('run').click()], ['Stop process', () => $('stop').click()], ['New file', () => $('new').click()], ['Search workspace', openWorkspaceSearch], ['Save checkpoint', () => $('save-checkpoint').click()],
    ['Import files', () => $('upload-files').click()], ['Import folder', () => $('upload-folder').click()], ['Scan project', scanWorkspace],
    ['Show terminal', () => showConsolePanel('terminal')], ['Show diagnostics', () => showConsolePanel('diagnostics')],
    ['Show agent tools', () => showConsolePanel('agent')], ['Run agent tool as operator', () => { showConsolePanel('agent'); openAgentRunner('workspace_info'); }], ['Open public homepage', () => { location.href = '/'; }],
  ];
  const commandPalette = $('command-palette'), commandInput = $('command-input'), commandList = $('command-list');
  const drawCommands = query => {
    const matches = commandEntries.filter(([label]) => label.toLowerCase().includes(query.toLowerCase()));
    commandList.replaceChildren(...matches.map(([label, action]) => { const button = document.createElement('button'); button.className = 'command-item'; button.textContent = label; button.onclick = () => { commandPalette.classList.remove('open'); action(); }; return button; }));
  };
  const openCommands = () => { commandPalette.classList.add('open'); commandInput.value = ''; drawCommands(''); commandInput.focus(); };
  $('command-trigger').onclick = openCommands; commandInput.oninput = () => drawCommands(commandInput.value);
  commandInput.onkeydown = event => { if (event.key === 'Escape') commandPalette.classList.remove('open'); if (event.key === 'Enter') commandList.querySelector('button')?.click(); };
  addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openCommands(); } if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); openWorkspaceSearch(); } if (event.key === 'Escape') { commandPalette.classList.remove('open'); $('workspace-search-dialog').classList.remove('open'); $('agent-runner-dialog').classList.remove('open'); } });
  term.onData(shell.send);
  new ResizeObserver(() => { fit.fit(); shell.resize(term.cols, term.rows); }).observe($('terminal'));

  const createBrowserPreview = () => {
    const host = $('view');
    if (!previewAvailable) {
      host.replaceChildren();
      const message = document.createElement('div'); message.className = 'tree-empty';
      message.textContent = `Preview bridge unavailable. The workspace and runtime are ready; restart the local stack or check the preview Service Worker. ${previewError}`;
      host.append(message);
      return { destroy() { host.replaceChildren(); }, ports: new Set() };
    }
    host.innerHTML = '<div class=\"preview-toolbar\"><button type=\"button\" data-action=\"reload\" title=\"Reload preview\">↻</button><select data-action=\"ports\" aria-label=\"Preview port\"><option value=\"\">Waiting for a web server…</option></select><input data-action=\"address\" aria-label=\"Preview address\" placeholder=\"localhost:3000/\"><button type=\"button\" data-action=\"go\">Go</button></div><iframe title=\"Isolated Browser Runtime preview\" sandbox=\"allow-scripts allow-same-origin allow-forms allow-popups allow-downloads\" referrerpolicy=\"no-referrer\"></iframe>';
    const frame = host.querySelector('iframe'), address = host.querySelector('input'), select = host.querySelector('select');
    const ports = new Set(); const preferred = [3000, 5173, 4173, 8080, 8000, 4200, 4321, 5000];
    let selectedPort;
    const navigate = (port, path = '/') => { if (!Number.isInteger(port) || port < 1 || port > 65535) return; selectedPort = port; address.value = `localhost:${port}${path}`; frame.src = `${previewOrigin}/__browser_runtime_preview__/${browserSession}/${port}${path}?v=${Date.now()}`; $('preview-state').textContent = `Opening isolated preview · ${port}`; };
    const sync = () => { const prior = select.value; select.replaceChildren(new Option(ports.size ? 'Select preview port…' : 'Waiting for web server…', '')); for (const port of [...ports].sort((a,b) => { const rank = n => { const i = preferred.indexOf(n); return i < 0 ? 999 : i; }; return rank(a)-rank(b) || a-b; })) select.add(new Option(`${port}${preferred.includes(port) ? ' · app' : ' · service'}`, String(port))); if (prior && ports.has(Number(prior))) select.value = prior; };
    const off = rt.onPort(port => { ports.add(port); sync(); if (!selectedPort || preferred.includes(port)) navigate(port); });
    select.onchange = () => { const port = Number(select.value); if (ports.has(port)) navigate(port); };
    const go = () => { const match = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1):(\d+)(\/.*)?$/.exec(address.value.trim()); if (!match) { $('preview-state').textContent = 'Use localhost:<port>/<path>'; return; } navigate(Number(match[1]), match[2] || '/'); };
    address.onkeydown = event => { if (event.key === 'Enter') go(); }; host.querySelector('[data-action=go]').onclick = go;
    const reload = () => { if (selectedPort) navigate(selectedPort, address.value.replace(/^.*:[0-9]+/, '') || '/'); };
    host.querySelector('[data-action=reload]').onclick = reload;
    frame.addEventListener('load', () => { if (frame.src && frame.src !== 'about:blank') $('preview-state').textContent = `Live preview · ${selectedPort}`; });
    sync(); return { destroy() { off(); host.replaceChildren(); }, reload, get frame() { return frame; }, ports };
  };
  let mini = runtimeMode === 'vivari' ? miniBrowser($('view'), rt) : createBrowserPreview();
  const hmr = runtimeMode === 'browser' && typeof rt.createHMR === 'function' ? rt.createHMR({ debounceMs: 160 }) : undefined;
  let previewHMRDisconnect;
  const offHmr = hmr?.subscribe(change => {
    const paths = change.changes.map(item => item.type + ' ' + item.path).join(', ');
    log.add('hmr', change.kind === 'reload' ? 'warn' : 'log', change.kind + ': ' + paths + ' · affected ' + change.affectedModules.length + ' module(s)');
    if (change.kind === 'reload') mini?.reload?.();
  });
  const previewFrame = mini?.frame;
  if (hmr && previewFrame && previewOrigin) {
    previewFrame.addEventListener('load', () => {
      previewHMRDisconnect?.();
      const channel = new MessageChannel();
      previewHMRDisconnect = hmr.connect(channel.port1);
      previewFrame.contentWindow?.postMessage({ type: 'browser-runtime-hmr-connect', session: browserSession }, previewOrigin, [channel.port2]);
    });
  }
  let remoteSession;
  const onBrowserRuntimePreviewRequest = async event => {
    const data = event.data;
    if (runtimeMode !== 'browser' || event.origin !== previewOrigin || event.source !== browserSetupFrame?.contentWindow || data?.type !== 'browser-runtime-preview-request' || data.session !== browserSession) return;
    // The shared setup frame retains the Service Worker's MessagePort in its
    // pending map and relays requests by ID. Reply through window.postMessage;
    // the port is deliberately not transferred to this cross-origin parent.
    if (typeof data.requestId !== 'string' || !/^\d+-[a-f0-9]+$/i.test(data.requestId)) return;
    let response;
    try {
      const method = String(data.method || 'GET').toUpperCase();
      if (!Number.isInteger(data.port) || data.port < 1 || data.port > 65535 || typeof data.path !== 'string' || !data.path.startsWith('/') || data.path.includes('..') || !['GET', 'HEAD'].includes(method)) throw new Error('invalid preview request');
      // Keep the host request deadline below the setup-frame (32s) and
      // Service Worker (35s) response deadlines.
      const result = await rt.request(data.port, data.path, method, 30_000);
      let body = result.body;
      const contentType = String(result.headers['content-type'] || '').toLowerCase();
      if (method === 'GET' && contentType.includes('text/html') && typeof body === 'string') {
        const diagnosticScript = body.includes('data-browser-runtime-diagnostics-v1') ? '' : previewDiagnosticsScript({ session: browserSession, parentOrigin: location.origin, source: 'browser-preview' });
        const bridgeScript = '<script data-browser-runtime-hmr>(function(){' +
          'const session=' + JSON.stringify(browserSession) + ';' +
          'const parentOrigin=' + JSON.stringify(location.origin) + ';' +
          'addEventListener("message",function(event){const data=event.data;const port=event.ports&&event.ports[0];' +
          'if(event.source!==parent||event.origin!==parentOrigin||data?.type!=="browser-runtime-hmr-connect"||data.session!==session||!port){port?.close();return;}' +
          'port.onmessage=function(messageEvent){const update=messageEvent.data;' +
          'if(update?.protocol!=="browser-runtime/hmr"||update.version!==1)return;' +
          'if(update.kind==="reload"){return;}if(update.kind!=="update")return;' +
          'if(String(update.reason||"").startsWith("adapter:"))return;if(update.reason!=="built-in-css-hmr"){location.reload();return;}' +
          'const paths=(update.changes||[]).filter(change=>change.type!=="deleted"&&typeof change.path==="string"&&change.path.toLowerCase().endsWith(".css")).map(change=>change.path.replace(/^\\/+/, ""));' +
          'if(!paths.length){location.reload();return;}let matched=0;' +
          'document.querySelectorAll("link[rel~=stylesheet][href]").forEach(link=>{const url=new URL(link.href,location.href);const path=url.pathname.replace(/^\\/+/, "");' +
          'if(!paths.some(file=>path===file||path.endsWith("/"+file)))return;' +
          'const replacement=link.cloneNode();url.searchParams.set("browser-runtime-hmr",String(update.sequence));replacement.href=url.href;' +
          'replacement.onload=()=>link.remove();replacement.onerror=()=>location.reload();link.after(replacement);matched++;});' +
          'if(!matched)location.reload();};port.start?.();port.postMessage({protocol:"browser-runtime/hmr",version:1,type:"ready"});});})();</script>';
        const injected = diagnosticScript + bridgeScript;
        // Run diagnostics before every application script. Appending at the end
        // of <head> lets an earlier starter previewHook claim the global guard,
        // preventing the full origin/session-bound instrumentation from loading.
        const headOpening = body.match(/<head[^>]*>/i);
        body = headOpening
          ? body.replace(headOpening[0], headOpening[0] + injected)
          : injected + body;
      }
      const headers = { ...result.headers };
      if (body !== result.body) { delete headers['content-length']; delete headers['content-encoding']; }
      response = { status: result.status, headers, body };
    } catch (error) {
      response = { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: error instanceof Error ? error.message : String(error) };
    }
    browserSetupFrame?.contentWindow?.postMessage({
      type: 'browser-runtime-preview-response', session: browserSession, requestId: data.requestId, response,
    }, previewOrigin);
  };
  if (previewAvailable) addEventListener('message', onBrowserRuntimePreviewRequest);
  $('web').onclick = async () => {
    $('web').disabled = true;
    try {
      const response = await fetch('/api/browser/config', { cache: 'no-store', headers: { Accept: 'application/json' } });
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        throw new Error(`Browser configuration expected JSON from ${response.url}, but received ${contentType || 'an unknown content type'} (HTTP ${response.status}). Stop old servers and restart the current stack with npm start.`);
      }
      const config = await response.json();
      if (!response.ok || !config?.url || !config?.token) throw new Error(config?.error || `Remote Browser configuration is unavailable (HTTP ${response.status}). Start the full local stack with npm start.`);
      remoteSession?.close(); remoteSession = undefined;
      mini?.destroy(); mini = undefined;
      remoteSession = remoteBrowser($('view'), { url: config.url, token: config.token });
    } catch (error) {
      log.add('browser', 'error', error instanceof Error ? error.message : String(error));
      alert(error instanceof Error ? error.message : String(error));
    } finally { $('web').disabled = false; }
  };
  const runtime = lang && new LanguageRuntime(name);
  const print = d => term.write(d.replace(/\n/g, '\r\n'));
  let job, server, preview, runMode = 'shell', pythonRunId = 0, pythonController;
  let apiServer, apiController, apiStartPromise;
  let shellRunPending = false, npmController;

  const startProjectApi = async () => {
    if (apiServer) return apiServer;
    if (apiStartPromise) return apiStartPromise;
    const projectFiles = await rt.list();
    if (!projectFiles.includes('backend/main.py')) return null;
    apiStartPromise = (async () => {
      const controller = new AbortController();
      apiController = controller;
      try {
        const code = await rt.readText('backend/main.py');
        let packages = ['fastapi'];
        if (projectFiles.includes('backend/requirements.txt')) {
          const declared = (await rt.readText('backend/requirements.txt')).split(/\r?\n/).map(line => line.replace(/#.*/, '').trim()).filter(Boolean);
          if (declared.length) packages = declared;
        }
        print('Starting FastAPI Python sidecar…\n');
        log.add('python-api', 'log', `Loading backend/main.py and Python packages: ${packages.join(', ')}`);
        const started = await PythonServer.start(code, { packages, signal: controller.signal, log: line => { print(line); log.add('python-api', /Traceback|Error/.test(line) ? 'error' : 'log', line); } });
        if (controller.signal.aborted) { started.dispose(); throw new Error('Python API startup cancelled'); }
        apiServer = started;
        const health = await apiServer.request('/api/health');
        if (health.status < 200 || health.status >= 300) throw new Error(`FastAPI health check returned HTTP ${health.status}: ${health.body}`);
        print('FastAPI sidecar ready · SQLite in-memory database active.\n');
        log.add('python-api', 'log', `FastAPI sidecar ready: ${health.body}`);
        return apiServer;
      } catch (error) {
        apiServer?.dispose(); apiServer = undefined;
        const message = error instanceof Error ? error.message : String(error);
        print(`FastAPI sidecar failed: ${message}\n`); log.add('python-api', 'error', message);
        throw error;
      } finally { if (apiController === controller) apiController = undefined; apiStartPromise = undefined; }
    })();
    return apiStartPromise;
  };

  // Only the isolated preview iframe may request /api routes from the Python sidecar.
  const onNomaApiMessage = async event => {
    const frame = $('view').querySelector('iframe');
    const data = event.data;
    if (event.origin !== previewOrigin || !frame || event.source !== frame.contentWindow || !data || data.type !== 'noma:api-request') return;
    const respond = value => { try { event.source.postMessage({ type: 'noma:api-response', id: data.id, ...value }, previewOrigin); } catch {} };
    if (!Number.isSafeInteger(data.id) || typeof data.path !== 'string' || !data.path.startsWith('/api/')) return respond({ error: 'invalid API request path or id' });
    const method = String(data.method || 'GET').toUpperCase();
    if (!['GET','POST','PUT','PATCH','DELETE'].includes(method)) return respond({ error: 'unsupported HTTP method' });
    if (typeof data.body === 'string' && data.body.length > 1024 * 1024) return respond({ error: 'request body exceeds 1 MiB' });
    if (!apiServer) return respond({ error: 'FastAPI sidecar is not running. Press Run and check the Python API log.' });
    const headers = {};
    if (data.headers && typeof data.headers === 'object') {
      for (const [key, value] of Object.entries(data.headers)) if (['content-type','accept'].includes(key.toLowerCase()) && typeof value === 'string') headers[key.toLowerCase()] = value.slice(0, 200);
    }
    try {
      const result = await apiServer.request(data.path, { method, body: typeof data.body === 'string' ? data.body : '', headers });
      log.add('python-api', result.status >= 400 ? 'error' : 'log', `${method} ${result.status} ${data.path}`);
      respond({ status: result.status, headers: result.headers, body: result.body });
    } catch (error) { respond({ error: error instanceof Error ? error.message : String(error) }); }
  };
  addEventListener('message', onNomaApiMessage);
  $('run').onclick = async () => {
    await save(); $('run').disabled = true; $('stop').disabled = false; $('status').textContent = 'Running…';
    if (py) {
      const runId = ++pythonRunId;
      pythonController?.abort(); pythonController = new AbortController();
      remoteSession?.close(); remoteSession = undefined;
      server?.dispose(); server = undefined; preview?.destroy(); preview = undefined;
      mini?.destroy(); mini = undefined; runMode = 'python';
      print('Installing from PyPI and starting…\n');
      try {
        const started = await PythonServer.start(editor.getValue(), { packages: py.packages, signal: pythonController.signal, log: d => { print(d); log.add('process', /Traceback|Error/.test(d) ? 'error' : 'log', d); } });
        if (runId !== pythonRunId) { started.dispose(); return; }
        pythonController = undefined;
        server = started;
        preview?.destroy();
        preview = previewPython($('view'), server, log);
        $('run').disabled = false; $('stop').disabled = false; $('status').textContent = 'Python server running'; $('status').classList.add('ready');
      } catch (e) {
        if (runId === pythonRunId) { pythonController = undefined; print((e instanceof Error ? e.message : String(e)) + '\n'); runMode = 'shell'; $('run').disabled = false; $('stop').disabled = true; $('status').textContent = 'Python startup failed'; mini = runtimeMode === 'vivari' ? miniBrowser($('view'), rt) : createBrowserPreview(); }
      }
      return;
    }
    if (!runtime) {
      if (shellRunPending) return;
      shellRunPending = true;
      runMode = runtimeMode === 'browser' ? 'browser-process' : 'shell';
      try { await startProjectApi(); } catch { /* The frontend remains usable; API diagnostics explain the failure. */ }
      if (runtimeMode === 'browser') {
        if (!nativeStarter) {
          print('unsupported-capability: this project requires the Vivari VM adapter. Switch Runtime to Vivari VM to use Vite, native packages or a full interactive shell.\n');
          log.add('runtime', 'warn', `Browser Runtime cannot execute the ${name} starter as a full VM project.`);
          runMode = 'shell'; shellRunPending = false; return term.focus();
        }
        print('Browser Runtime · installing pure-JavaScript dependencies…\n');
        const installJob = rt.exec('npm', ['install'], { timeoutMs: 180_000 }); job = installJob;
        installJob.stdout.subscribe(print); installJob.stderr.subscribe(d => { print(d); log.add('process', 'error', d); });
        try {
          const installed = await installJob.wait();
          if (installed.status !== 'completed') throw new Error(`npm install ${installed.status}: ${installed.stderr || installed.stdout}`);
          if (job !== installJob) return;
          print('Dependencies ready. Starting the first-party app server…\n');
          const startJob = rt.exec('npm', ['start'], { timeoutMs: 300_000 }); job = startJob;
          startJob.stdout.subscribe(print); startJob.stderr.subscribe(d => { print(d); log.add('process', 'error', d); });
          void startJob.wait().then(result => {
            print(`\n[Browser Runtime process ${result.status}${result.exitCode === null ? '' : ` · exit ${result.exitCode}`}]\n`);
            if (job === startJob) { job = undefined; runMode = 'shell'; $('run').disabled = false; $('stop').disabled = true; $('status').textContent = result.status === 'completed' ? 'Completed' : 'Stopped'; $('status').classList.add('ready'); }
          });
        } catch (error) {
          if (!(error instanceof DOMException && error.name === 'AbortError')) { const message = error instanceof Error ? error.message : String(error); print(`Browser Runtime startup failed: ${message}\n`); log.add('process', 'error', message); }
          runMode = 'shell'; $('stop').disabled = true; $('status').textContent = 'Startup failed';
        } finally { shellRunPending = false; $('run').disabled = false; }
        return term.focus();
      }
      npmController = new AbortController();
      print('Preparing Vivari npm package manager…\n');
      try {
        const version = await rt.preparePackageManager(120_000, npmController.signal);
        npmController = undefined;
        print(`npm ${version} ready. Installing project dependencies…\n`);
        await shell.send(`npm install && ${project.run}\r`);
      } catch (e) {
        npmController = undefined;
        if (!(e instanceof DOMException && e.name === 'AbortError')) {
          const message = e instanceof Error ? e.message : String(e);
          print(`npm setup failed: ${message}\n`);
          log.add('process', 'error', message);
        } else print('npm initialization cancelled.\n');
      } finally { shellRunPending = false; }
      return term.focus();
    }
    if (job?.status === 'running') return;
    runMode = 'language'; job = runtime.run(editor.getValue());
    const languageJob = job;
    job.stdout.subscribe(print); job.stderr.subscribe(d => { print(d); log.add('process', 'error', d); });
    void job.wait().then(result => { if (job !== languageJob) return; print(`\n[${result.status}${result.exitCode === null ? '' : ` · exit ${result.exitCode}`} ]\n`); job = undefined; runMode = 'shell'; $('run').disabled = false; $('stop').disabled = true; $('status').textContent = result.status === 'completed' ? 'Execution complete' : 'Execution stopped'; $('status').classList.toggle('ready', result.status === 'completed'); });
  };
  $('stop').onclick = () => {
    if (runMode === 'python') {
      pythonRunId++; pythonController?.abort(); pythonController = undefined; server?.dispose(); server = undefined; preview?.destroy(); preview = undefined; runMode = 'shell'; $('run').disabled = false; $('stop').disabled = true; $('status').textContent = 'Stopped'; $('status').classList.remove('ready');
      if (!mini) mini = runtimeMode === 'vivari' ? miniBrowser($('view'), rt) : createBrowserPreview();
    } else if (runMode === 'language' || runMode === 'browser-process') { job?.kill(); job = undefined; runMode = 'shell'; shellRunPending = false; $('run').disabled = false; $('stop').disabled = true; $('status').textContent = 'Stopped'; $('status').classList.remove('ready'); }
    else { npmController?.abort(); npmController = undefined; apiController?.abort(); apiController = undefined; apiServer?.dispose(); apiServer = undefined; shell.send('\x03'); }
  };
  addEventListener('pagehide', () => { previewHMRDisconnect?.(); offHmr?.(); hmr?.close(); removeEventListener('message', onNomaApiMessage); removeEventListener('message', onBrowserRuntimePreviewRequest); uploadAbort.abort(); browserSetupFrame?.remove(); remoteSession?.close(); pythonController?.abort(); apiController?.abort(); apiServer?.dispose(); npmController?.abort(); server?.dispose(); runtime?.dispose(); shell.send('\x03'); });
  const workspace = $('workspace');
  const panePrefs = (() => { try { return JSON.parse(localStorage.getItem('runtime-ide-pane-sizes') || '{}'); } catch { return {}; } })();
  if (Number.isFinite(panePrefs.sidebar)) document.documentElement.style.setProperty('--sidebar-width', `${Math.max(180, Math.min(420, panePrefs.sidebar))}px`);
  if (Number.isFinite(panePrefs.preview)) document.documentElement.style.setProperty('--preview-width', `${Math.max(280, Math.min(680, panePrefs.preview))}px`);
  if (Number.isFinite(panePrefs.terminal)) document.documentElement.style.setProperty('--terminal-height', `${Math.max(140, Math.min(520, panePrefs.terminal))}px`);
  const rememberPaneSizes = () => {
    const css = getComputedStyle(document.documentElement);
    const sizes = { sidebar: parseFloat(css.getPropertyValue('--sidebar-width')) || 252, preview: parseFloat(css.getPropertyValue('--preview-width')) || 480, terminal: parseFloat(css.getPropertyValue('--terminal-height')) || 260 };
    try { localStorage.setItem('runtime-ide-pane-sizes', JSON.stringify(sizes)); } catch {}
  };
  document.querySelectorAll('.resize-handle').forEach(handle => {
    const axis = handle.dataset.resize;
    const resizeAt = (event) => {
      const rect = workspace.getBoundingClientRect();
      if (axis === 'sidebar') document.documentElement.style.setProperty('--sidebar-width', `${Math.max(180, Math.min(420, event.clientX - rect.left))}px`);
      if (axis === 'preview') document.documentElement.style.setProperty('--preview-width', `${Math.max(280, Math.min(680, rect.right - event.clientX))}px`);
      if (axis === 'terminal') document.documentElement.style.setProperty('--terminal-height', `${Math.max(140, Math.min(520, rect.bottom - event.clientY))}px`);
      editor.layout(); fit.fit();
    };
    handle.addEventListener('pointerdown', event => {
      event.preventDefault(); handle.setPointerCapture(event.pointerId); handle.classList.add('dragging'); document.body.classList.add('resizing'); if (axis === 'terminal') document.body.classList.add('row-resize');
      const move = e => resizeAt(e);
      const finish = () => { handle.classList.remove('dragging'); document.body.classList.remove('resizing','row-resize'); rememberPaneSizes(); handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', finish); editor.layout(); fit.fit(); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', finish); handle.addEventListener('pointercancel', finish);
    });
    handle.addEventListener('keydown', event => {
      if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault(); const delta = event.shiftKey ? 32 : 12; const css = getComputedStyle(document.documentElement);
      if (axis === 'sidebar') document.documentElement.style.setProperty('--sidebar-width', `${Math.max(180, Math.min(420, parseFloat(css.getPropertyValue('--sidebar-width')) + (event.key === 'ArrowRight' ? delta : event.key === 'ArrowLeft' ? -delta : 0)))}px`);
      if (axis === 'preview') document.documentElement.style.setProperty('--preview-width', `${Math.max(280, Math.min(680, parseFloat(css.getPropertyValue('--preview-width')) + (event.key === 'ArrowLeft' ? delta : event.key === 'ArrowRight' ? -delta : 0)))}px`);
      if (axis === 'terminal') document.documentElement.style.setProperty('--terminal-height', `${Math.max(140, Math.min(520, parseFloat(css.getPropertyValue('--terminal-height')) + (event.key === 'ArrowUp' ? delta : event.key === 'ArrowDown' ? -delta : 0)))}px`);
      rememberPaneSizes(); editor.layout(); fit.fit();
    });
  });
  window.addEventListener('resize', () => { editor.layout(); fit.fit(); });
  await open(project.open);
  setInterval(refresh, 2000);
  $('run').disabled = false; $('stop').disabled = true;
  $('status').textContent = runtimeMode === 'browser' && !previewAvailable ? 'Ready · preview offline' : 'Ready'; $('status').classList.add('ready');
  const surfaceConfigPromise = fetch('/app-config', { cache: 'no-store' }).then(response => response.ok ? response.json() : null).catch(() => null);
  void surfaceConfigPromise.then(config => {
    if (config?.playgroundUrl) { const link = $('surface-playground'); if (link) link.href = config.playgroundUrl; }
  });
  $('runtime-detail').textContent = runtimeMode === 'browser' ? 'Worker runtime · virtual filesystem · isolated preview' : 'Vivari VM · interactive shell · Vite / npm';
  $('project-card-status').textContent = runtimeMode === 'browser' ? 'First-party runtime ready' : 'Vivari VM connected';
} catch (e) {
  $('status').textContent = 'Failed to start: ' + e.message; $('status').classList.add('failed');
  throw e;
}
