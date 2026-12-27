import { BrowserRuntime, agentTools, DevLog, detectProject } from '../dist/browser.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const initialTemplate = params.get('template') || 'vanilla';
const validTemplates = new Set(['vanilla', 'typescript', 'react', 'vue']);
const template = validTemplates.has(initialTemplate) ? initialTemplate : 'vanilla';
const workspaceId = `browser-runtime-playground-${template}`;
// Resolve cross-surface URLs from the local launcher so custom ports keep working.
void fetch('/app-config', { cache: 'no-store' }).then(response => response.ok ? response.json() : null).then(config => {
  if (config?.ideUrl) $('open-ide').href = config.ideUrl;
  if (config?.browserUrl) $('open-browser').href = config.browserUrl;
}).catch(() => {});
let runtime, editor, fallback = false, currentFile = '', activeProcess, previewPort, offPort, saveTimer, selectedTool = '';
const devLog = new DevLog();
let previewOrigin = '', previewSession = '', setupFrame, previewReady = false, requestCounter = 0;
let files = [];
const print = value => { const output = $('output'); output.textContent += String(value); output.scrollTop = output.scrollHeight; };
const setStatus = (text, ready = false) => { $('runtime-status').textContent = text; $('runtime-dot').classList.toggle('ready', ready); };
const MonacoEnvironmentBase = new URL('/node_modules/monaco-editor/min/', location.origin).href;
// A same-origin worker script preserves a valid HTTP base for Monaco's AMD loader.
window.MonacoEnvironment = { getWorkerUrl() { return new URL('/ide/monaco-worker-bootstrap.js', location.origin).href; } };

async function initializeEditor() {
  try {
    require.config({ paths: { vs: new URL('vs', MonacoEnvironmentBase).href.replace(/\/$/, '') } });
    const monaco = await new Promise((resolve, reject) => require(['vs/editor/editor.main'], () => resolve(window.monaco), reject));
    editor = monaco.editor.create($('editor'), { value: '', language: 'javascript', theme: 'vs-dark', automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, padding: { top: 16 } });
    editor.onDidChangeModelContent(scheduleSave);
  } catch (error) {
    fallback = true; $('editor').hidden = true; $('fallback-code').style.display = 'block'; $('fallback-code').addEventListener('input', scheduleSave);
    print(`Monaco could not initialize; using the plain editor fallback: ${String(error)}\n`);
  }
}
function editorValue() { return fallback ? $('fallback-code').value : editor?.getValue() ?? ''; }
function setEditorValue(value, path) {
  currentFile = path;
  if (fallback) $('fallback-code').value = value;
  else {
    editor.setValue(value);
    const ext = path.split('.').pop();
    const lang = ext === 'tsx' || ext === 'jsx' ? 'javascript' : ext === 'ts' ? 'typescript' : ext === 'html' ? 'html' : ext === 'css' ? 'css' : 'javascript';
    const model = editor.getModel();
    if (model) window.monaco.editor.setModelLanguage(model, lang);
  }
  $('file-status').textContent = path;
  drawFiles();
}
async function refreshFiles() {
  files = await runtime.list();
  drawFiles();
  const preferred = template === 'vanilla' ? 'server.js' : template === 'typescript' ? 'server.ts' : template === 'react' ? 'client.tsx' : 'client.ts';
  if (!currentFile || !files.includes(currentFile)) await openFile(files.includes(preferred) ? preferred : files[0]);
}
function drawFiles() {
  $('files').replaceChildren(...files.map(path => {
    const button = document.createElement('button'); button.className = `pg-starter ${path === currentFile ? 'active' : ''}`;
    const badge = document.createElement('b'); badge.textContent = path.split('.').pop().slice(0, 2).toUpperCase();
    const label = document.createElement('span'); label.textContent = path; button.append(badge, label); button.onclick = () => openFile(path); return button;
  }));
  $('tabs').replaceChildren(...files.map(path => { const button = document.createElement('button'); button.className = `pg-tab ${path === currentFile ? 'active' : ''}`; button.textContent = path; button.onclick = () => openFile(path); return button; }));
}
async function openFile(path) { if (!path) return; await persistCurrent(); setEditorValue(await runtime.readText(path), path); }
async function persistCurrent() {
  if (!currentFile || !runtime) return;
  await runtime.writeFile(currentFile, editorValue());
  await runtime.save('autosave');
}
function scheduleSave() {
  clearTimeout(saveTimer); $('file-status').textContent = `${currentFile} · unsaved`;
  saveTimer = setTimeout(() => persistCurrent().then(() => { $('file-status').textContent = `${currentFile} · saved`; }).catch(error => print(`Save failed: ${error}\n`)), 350);
}

function connectPreviewChannel() {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { removeEventListener('message', onMessage); reject(new Error('The isolated preview bridge did not become ready within 30 seconds. Check the second-origin preview server and Service Worker support.')); }, 30000);
    const onMessage = async event => {
      if (event.origin !== previewOrigin || event.source !== setupFrame?.contentWindow || event.data?.session !== previewSession) return;
      const { type, requestId, port, path, method } = event.data;
      if (type === 'browser-runtime-preview-error') {
        clearTimeout(timeout); removeEventListener('message', onMessage); reject(new Error(event.data.message || 'preview bridge failed')); return;
      }
      if (type === 'browser-runtime-preview-ready') {
        clearTimeout(timeout); resolve(true); return;
      }
      if (type !== 'browser-runtime-preview-request') return;
      // The Service Worker transfers one MessagePort to its same-origin setup page.
      // The setup page forwards only a request ID here; the response returns through
      // window.postMessage instead of transferring that port a second time. This keeps
      // the cross-origin hop independent of browser-specific MessagePort re-transfer.
      if (typeof requestId !== 'string' || !/^\d+-[a-f0-9]+$/i.test(requestId)) return;
      let response;
      try {
        if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof path !== 'string' || !path.startsWith('/') || path.includes('..') || !['GET', 'HEAD'].includes(String(method).toUpperCase())) throw new Error('invalid preview request');
        // Bundle generation can take longer on slower browser engines, especially after a large npm install.
        // Keep this host-side deadline above the Service Worker message deadline.
        const result = await runtime.request(port, path, String(method).toUpperCase(), 30_000);
        response = { status: result.status, headers: result.headers, body: result.body };
      } catch (error) {
        response = { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: error instanceof Error ? error.message : String(error) };
      }
      setupFrame?.contentWindow?.postMessage({
        type: 'browser-runtime-preview-response', session: previewSession, requestId, response,
      }, previewOrigin);
    };
    addEventListener('message', onMessage);
  });
}
async function initializePreview() {
  const response = await fetch('/preview-port', { cache: 'no-store' });
  if (!response.ok) throw new Error(`Preview host configuration returned HTTP ${response.status}`);
  const portText = (await response.text()).trim();
  if (!/^\d+$/.test(portText)) throw new Error('Preview host returned an invalid port');
  previewOrigin = `${location.protocol}//${location.hostname}:${portText}`;
  previewSession = crypto.randomUUID();
  setupFrame = document.createElement('iframe');
  setupFrame.title = 'Isolated Browser Runtime preview bridge';
  // Keep the bridge in the active browsing tree. Firefox can suspend or defer
  // cross-origin service-worker clients that are display:none, even after their
  // initial ready message. Offscreen keeps the client alive without exposing UI.
  setupFrame.tabIndex = -1;
  setupFrame.setAttribute('aria-hidden', 'true');
  setupFrame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
  setupFrame.src = `${previewOrigin}/__browser-runtime-setup.html?session=${encodeURIComponent(previewSession)}&parent=${encodeURIComponent(location.origin)}`;
  document.body.append(setupFrame);
  await connectPreviewChannel();
  previewReady = true;
}
function previewUrl(port, path = '/') { return `${previewOrigin}/__browser_runtime_preview__/${previewSession}/${port}${path.startsWith('/') ? path : '/' + path}`; }
function showPreview(port, path = '/') {
  previewPort = port; $('preview-address').value = `localhost:${port}${path}`; $('preview-empty').hidden = true; $('preview-frame').hidden = false;
  $('preview-frame').src = previewUrl(port, path) + `?v=${Date.now()}`; $('preview-state').textContent = `Opening isolated preview · ${port}`;
  $('preview-frame').onload = () => { $('preview-state').textContent = `Live preview · ${port}`; };
}
let previewUnavailableReported = false;
function registerPort(port) {
  if (!previewReady) {
    if (!previewUnavailableReported) { previewUnavailableReported = true; print(`\n[App is listening on ${port}, but the isolated preview bridge is not connected.]\n`); }
    return;
  }
  const known = new Set([3000, 5173, 4173, 8080, 8000, 4200, 4321, 5000]);
  if (!previewPort || known.has(port)) showPreview(port);
  else print(`\n[service detected on port ${port}; keeping current preview]\n`);
}
async function initializeRuntime() {
  // The workspace and execution engine must boot independently of the preview
  // host. A blocked/missing Service Worker should degrade preview, not disable Run.
  setStatus('Loading first-party Browser Runtime…');
  runtime = await BrowserRuntime.create({ workspaceId, maxProcesses: 6, maxOutputChars: 1_000_000, timeoutMs: 120_000, npmTimeoutMs: 180_000 });
  const restored = await runtime.load('autosave').catch(() => false);
  if (!restored || !(await runtime.list()).length) runtime.bootstrap(template);
  offPort = runtime.onPort(registerPort);
  await refreshFiles();
  registerAgentTools();
  $('run').disabled = false;

  try {
    setStatus('Connecting isolated preview…');
    await initializePreview();
    setStatus('Browser Runtime ready · preview connected', true);
  } catch (error) {
    setupFrame?.remove(); setupFrame = undefined; previewReady = false;
    $('preview-state').textContent = 'Preview bridge unavailable';
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    print(`\n[Preview is unavailable, but the runtime is ready. Start the app normally; reconnect the preview bridge by restarting the local stack if needed.]\n${detail}\n${error?.stack || ''}\n`);
    setStatus('Runtime ready · preview unavailable', true);
  }
}
function killProcess() { if (activeProcess?.status === 'running') activeProcess.kill(); activeProcess = undefined; $('stop').disabled = true; $('run').disabled = false; setStatus('Stopped'); }
async function runProject() {
  await persistCurrent(); killProcess(); $('output').textContent = ''; $('run').disabled = true; $('stop').disabled = false;
  setStatus('Installing pure-JavaScript dependencies…');
  const install = runtime.exec('npm', ['install'], { timeoutMs: 180_000 }); activeProcess = install;
  install.stdout.subscribe(print); install.stderr.subscribe(print);
  const installed = await install.wait();
  if (installed.status !== 'completed') {
    print(`\n[install ${installed.status}; exit ${installed.exitCode}]\n`); $('run').disabled = false; $('stop').disabled = true; setStatus('Install failed'); return { started: false, stage: 'install', status: installed.status, exitCode: installed.exitCode };
  }
  print('\n[dependencies ready]\n');
  if (activeProcess !== install) return { started: false, stage: 'install', status: 'cancelled' };
  const start = runtime.exec('npm', ['start'], { timeoutMs: 300_000 }); activeProcess = start;
  start.stdout.subscribe(print); start.stderr.subscribe(print);
  void start.wait().then(result => {
    print(`\n[process ${result.status}; exit ${result.exitCode}]\n`);
    if (activeProcess === start) { activeProcess = undefined; $('run').disabled = false; $('stop').disabled = true; setStatus(result.status === 'completed' ? 'Process completed' : 'Process stopped', result.status === 'completed'); }
  });
  setStatus('Starting app… waiting for its preview port');
  return { started: true, processId: start.processId ?? null, state: runtime.inspect() };
}
async function resetStarter() {
  killProcess(); offPort?.(); await runtime.dispose();
  runtime = await BrowserRuntime.create({ workspaceId, maxProcesses: 6, maxOutputChars: 1_000_000, timeoutMs: 120_000, npmTimeoutMs: 180_000 });
  runtime.bootstrap(template); await runtime.save('autosave'); currentFile = ''; previewPort = undefined;
  $('preview-frame').hidden = true; $('preview-empty').hidden = false; $('preview-state').textContent = 'Waiting for a web server';
  offPort = runtime.onPort(registerPort); await refreshFiles(); registerAgentTools(); setStatus('Starter reset', true); $('output').textContent = 'Starter reset. Press Run to install and start it.\n';
}
async function createFile() {
  const path = prompt('New workspace file path', 'src/example.js');
  if (!path) return;
  await runtime.writeFile(path, ''); await refreshFiles(); await openFile(path);
  devLog.add('workspace', 'log', `Created ${path}`);
}
async function deleteCurrentFile() {
  if (!currentFile || !confirm(`Delete ${currentFile}?`)) return;
  const removed = currentFile; await runtime.deleteFile(removed); currentFile = '';
  await refreshFiles(); devLog.add('workspace', 'warn', `Deleted ${removed}`);
}
async function importFiles() {
  const input = $('import-input'); input.click();
}
$('import-input').onchange = async event => {
  const selected = Array.from(event.target.files || []); event.target.value = '';
  for (const file of selected) {
    const path = file.webkitRelativePath || file.name;
    if (/(^|\/)(node_modules|\.git|\.vivari)(\/|$)/.test(path)) continue;
    await runtime.writeFile(path, new Uint8Array(await file.arrayBuffer()));
  }
  await refreshFiles(); print(`Imported ${selected.length} file(s).\n`);
};
$('new-file').onclick = () => createFile().catch(error => print(`Create file failed: ${error}\n`));
$('delete-file').onclick = () => deleteCurrentFile().catch(error => print(`Delete failed: ${error}\n`));
$('import-files').onclick = importFiles;
$('download-file').onclick = async () => {
  if (!currentFile) return;
  const value = await runtime.readText(currentFile), blob = new Blob([value], { type: 'text/plain' }), url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = currentFile.split('/').pop(); a.click(); URL.revokeObjectURL(url);
};
const agentExtras = {
  project_analysis: ['Inspect the current workspace with bounded, read-only Runtime Intelligence. Does not execute project code.', {}, () => detectProject(runtime)],
  run_project: ['Install project dependencies and start the first-party npm start script; returns a failed status when installation cannot complete.', {}, runProject],
  save_checkpoint: ['Save a named Browser Runtime workspace snapshot.', { 'name?': 'string' }, async a => { await persistCurrent(); const name=typeof a.name==='string'&&a.name?a.name:'checkpoint'; await runtime.save(name); return {saved:true,name}; }],
};
let toolsWired = false;
function renderTools() {
  const list=$('tool-list'), defs=window.agent?.definitions||[]; list.replaceChildren();
  for(const def of defs){const button=document.createElement('button');button.className=`pg-tool-item ${selectedTool===def.name?'active':''}`;const strong=document.createElement('strong');strong.textContent=def.name;const small=document.createElement('small');small.textContent=def.description;button.append(strong,small);button.onclick=()=>{selectedTool=def.name;$('tool-args').value='{}';$('tool-output').textContent=JSON.stringify(def.input_schema,null,2);renderTools();};list.append(button);}
}
function registerAgentTools() {
  if (!runtime) return;
  const workspaceRuntime = {
    list: runtime.list.bind(runtime), listTree: runtime.listTree.bind(runtime), readText: runtime.readText.bind(runtime),
    writeFile: runtime.writeFile.bind(runtime), deleteFile: runtime.deleteFile.bind(runtime), deleteDirectory: runtime.deleteDirectory.bind(runtime),
    createDirectory: runtime.createDirectory.bind(runtime), exec: runtime.exec.bind(runtime), request: runtime.request.bind(runtime),
    inspect: runtime.inspect.bind(runtime), capabilities: runtime.capabilities, save: runtime.save.bind(runtime),
    onWorkspaceChange: async () => {
      const paths = await runtime.list();
      if (currentFile && !paths.includes(currentFile)) currentFile = '';
      else if (currentFile) setEditorValue(await runtime.readText(currentFile), currentFile);
      await refreshFiles();
    },
  };
  window.agent = agentTools(workspaceRuntime, devLog, agentExtras);
  window.runtime = runtime;
  if (!toolsWired) {
    $('tools').onclick=()=>{$('tool-modal').classList.add('open');renderTools();};
    $('close-tools').onclick=()=>$('tool-modal').classList.remove('open');
    $('execute-tool').onclick=async()=>{if(!selectedTool){$('tool-output').textContent='Select a tool first.';return;}$('execute-tool').disabled=true;try{const args=JSON.parse($('tool-args').value||'{}');const result=await window.agent.call(selectedTool,args);$('tool-output').textContent=JSON.stringify(result,null,2);devLog.add('operator-tool','log',`${selectedTool} completed`);}catch(error){$('tool-output').textContent=error?.stack||String(error);devLog.add('operator-tool','error',String(error));}finally{$('execute-tool').disabled=false;}};
    $('copy-tool-output').onclick=()=>navigator.clipboard?.writeText($('tool-output').textContent).catch(error=>devLog.add('operator-tool','warn',String(error)));
    toolsWired = true;
  }
  renderTools();
}
$('run').onclick = () => runProject().catch(error => { print(`\n${error?.stack || error}\n`); $('run').disabled = false; $('stop').disabled = true; setStatus('Runtime error'); });
$('stop').onclick = () => { killProcess(); setStatus('Stopped'); print('\n[stopped]\n'); };
$('save').onclick = () => persistCurrent().then(() => { $('file-status').textContent = `${currentFile} · saved`; }).catch(error => print(`Save failed: ${error}\n`));
$('reset').onclick = () => resetStarter().catch(error => print(`Reset failed: ${error}\n`));
$('clear-output').onclick = () => $('output').textContent = '';
$('preview-go').onclick = () => {
  const match = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1):(\d+)(\/.*)?$/.exec($('preview-address').value.trim());
  if (!match) { $('preview-state').textContent = 'Use localhost:<port>/<path>'; return; }
  showPreview(Number(match[1]), match[2] || '/');
};
$('preview-address').onkeydown = event => { if (event.key === 'Enter') $('preview-go').click(); };
$('preview-reload').onclick = () => { if (previewPort) showPreview(previewPort); };
$('close-limit').onclick = () => $('limit-modal').classList.remove('open');
$('starter-select').value = template;
$('starter-select').onchange = event => { location.href = `?template=${encodeURIComponent(event.target.value)}`; };
addEventListener('pagehide', () => { killProcess(); offPort?.(); runtime?.dispose(); setupFrame?.remove(); });
await initializeEditor();
try { await initializeRuntime(); } catch (error) { setStatus('Runtime failed'); print(`${error?.stack || error}\n`); }
