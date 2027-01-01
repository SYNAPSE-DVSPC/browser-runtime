import { BrowserRuntime } from '@gc_synapse/browser-runtime/bundle';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const starterName = params.get('starter') === 'vanilla' ? 'vanilla' : 'react';
const workspaceId = 'public-workspace-' + starterName + '-v1';
const templates = {
  react: {
    'package.json': JSON.stringify({name:'northstar-starter',private:true,type:'commonjs',scripts:{start:'node server.js'},dependencies:{react:'^19.0.0','react-dom':'^19.0.0'}},null,2)+'\n',
    'server.js': `const http = require('http');
const fs = require('fs');
const bundle = require('bundler').bundle('./App.tsx');
const styles = fs.readFileSync('./styles.css', 'utf8');
const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Northstar</title><style>' + styles + '</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>';
http.createServer((req, res) => {
  if (req.url === '/bundle.js') { res.setHeader('content-type', 'text/javascript; charset=utf-8'); return res.end(bundle); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(page);
}).listen(3000);
`,
    'App.tsx': `import { useState } from 'react';
import { createRoot } from 'react-dom/client';

function App() {
  const [count, setCount] = useState(0);
  return (
    <main className="page">
      <nav className="nav"><strong>northstar<span>.</span></strong><div>Product&nbsp;&nbsp; Studio&nbsp;&nbsp; About</div><button>Get started</button></nav>
      <section className="hero">
        <div className="eyebrow"><span></span> A clearer way forward</div>
        <h1>Make room for<br/><em>what’s next.</em></h1>
        <p>Bring your best ideas into focus. A considered workspace for teams building useful things with intention.</p>
        <button className="primary" onClick={() => setCount(value => value + 1)}>Explore the idea <span>↗</span></button>
        <div className="counter">You explored this idea <b>{count}</b> {count === 1 ? 'time' : 'times'}.</div>
      </section>
      <section className="feature"><div><small>01 / OUR APPROACH</small><h2>Clarity creates<br/>momentum.</h2></div><p>Start with a strong foundation, make thoughtful decisions, and keep moving. This sample is live: change the code and run it again to see your updates.</p></section>
      <footer>northstar studio <span>Built in Browser Runtime</span></footer>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<App />);
`,
    'styles.css': `*{box-sizing:border-box}body{margin:0;background:#f5f6f2;color:#17231e;font-family:Inter,Arial,sans-serif}.page{min-height:100vh;padding:0 8.5%;}.nav{height:76px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #dce3dc;font-size:12px;color:#65736a}.nav strong{font-size:19px;letter-spacing:-1px;color:#172d22}.nav strong span{color:#4fb28b}.nav button{border:1px solid #cbd8cd;background:transparent;padding:10px 15px;border-radius:3px;color:#264c39}.hero{padding:14vh 0 11vh;max-width:760px}.eyebrow{display:flex;align-items:center;gap:9px;color:#4f8067;text-transform:uppercase;letter-spacing:.14em;font-size:10px}.eyebrow span{width:7px;height:7px;background:#4fb28b;border-radius:50%}h1{font-size:clamp(52px,8vw,104px);line-height:.98;letter-spacing:-.075em;font-weight:600;margin:25px 0 22px}h1 em{color:#4a8768;font-style:normal}.hero p{max-width:470px;color:#66736b;font-size:15px;line-height:1.8}.primary{margin-top:24px;border:0;border-radius:3px;background:#174d3b;color:#fff;padding:14px 20px;font-size:12px}.primary span{margin-left:18px}.counter{margin-top:18px;color:#89958c;font-size:11px}.counter b{color:#365d45}.feature{display:grid;grid-template-columns:1fr 1fr;gap:15%;padding:36px 0;border-top:1px solid #dce3dc}.feature small{font-size:9px;letter-spacing:.15em;color:#6b9a7e}.feature h2{font-size:34px;letter-spacing:-.05em;line-height:1.1}.feature p{align-self:center;color:#69766d;font-size:13px;line-height:1.8}footer{display:flex;justify-content:space-between;padding:25px 0;color:#809087;font-size:10px;border-top:1px solid #dce3dc}footer span{color:#9ba59e}@media(max-width:600px){.page{padding:0 7%}.nav{height:62px}.nav div{display:none}.hero{padding:13vh 0 10vh}h1{font-size:58px}.hero p{font-size:13px}.feature{grid-template-columns:1fr;gap:0}.feature h2{font-size:30px}.feature p{margin-top:0}footer{font-size:9px}}
`
  },
  vanilla: {
    'package.json': JSON.stringify({name:'northstar-starter',private:true,type:'commonjs',scripts:{start:'node server.js'}},null,2)+'\n',
    'server.js': `const http = require('http');
const fs = require('fs');
const page = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + fs.readFileSync('./styles.css','utf8') + '</style></head><body>' + fs.readFileSync('./index.html','utf8') + '<script src="/app.js"></script></body></html>';
http.createServer((req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(page);}).listen(3000);
`,
    'index.html': '<main><p class="eyebrow">BROWSER RUNTIME STARTER</p><h1>Hello, world.</h1><p>Edit this page and run the project to see it here.</p><button id="count">Clicked 0 times</button></main>',
    'app.js': "let count=0;document.querySelector('#count').addEventListener('click',event=>{count++;event.currentTarget.textContent='Clicked '+count+' times';});",
    'styles.css': 'body{margin:0;background:#f5f6f2;color:#17231e;font:16px system-ui;padding:12vh 10vw}main{max-width:720px}.eyebrow{font-size:10px;letter-spacing:.16em;color:#4f8067}h1{font-size:clamp(48px,8vw,88px);letter-spacing:-.06em}p{color:#68766d;line-height:1.7}button{margin-top:18px;padding:13px 18px;background:#174d3b;color:white;border:0;border-radius:4px}'
  }
};
let runtime, editor, terminal, fitAddon, activeProcess, saveTimer, toastTimer, portOff;
let currentFile = '', terminalLine = '', history = [], historyIndex = 0, previewPort = 3000, lastPreviewHtml = '';
let dependenciesInstalled = false;
const logLines = [];
const setStatus = (value) => { $('runtime-status').textContent = value; $('terminal-state').textContent = value; };
function toast(message) {
  const node = $('toast'); node.textContent = message; node.classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('visible'), 2800);
}
function print(value, color = '') {
  const text = String(value);
  if (terminal) terminal.write(color + text + (color ? '\x1b[0m' : ''));
  logLines.push(text); $('output-host').textContent = logLines.join('');
  if (logLines.length > 1200) logLines.splice(0, logLines.length - 1200);
}
function promptTerminal() { terminal?.write('\r\n\x1b[38;2;156;227;196m~/northstar-starter\x1b[0m $ '); }
function languageFor(path) {
  const ext = path.split('.').pop().toLowerCase();
  return ({tsx:'typescript',ts:'typescript',jsx:'javascript',js:'javascript',mjs:'javascript',css:'css',html:'html',json:'json',md:'markdown',yml:'yaml',yaml:'yaml'})[ext] || 'plaintext';
}
function validPath(path) {
  const clean = String(path || '').replaceAll('\\','/').trim();
  return clean && clean.length <= 240 && !clean.startsWith('/') && !clean.split('/').some(x => !x || x === '.' || x === '..' || ['node_modules','.git','.vivari'].includes(x)) ? clean : '';
}
function setMobileView(view) {
  document.body.dataset.mobileView = view;
  document.querySelectorAll('.mobile-nav [data-mobile-view]').forEach(button => button.classList.toggle('active', button.dataset.mobileView === view));
  if (view === 'terminal') requestAnimationFrame(() => { fitAddon?.fit(); terminal?.focus(); });
  if (view === 'code') requestAnimationFrame(() => editor?.layout());
  if (view === 'preview' && lastPreviewHtml) requestAnimationFrame(() => {});
}
function setDock(view) {
  const term = view === 'terminal';
  $('terminal-host').hidden = !term; $('output-host').hidden = term;
  document.querySelectorAll('.dock-tab').forEach(button => button.classList.toggle('active', button.dataset.dock === view));
  if (term) requestAnimationFrame(() => fitAddon?.fit());
}
function editorValue() { return editor ? editor.getValue() : $('editor-fallback').value; }

const models = new Map();
let monacoApi;
async function initializeEditor() {
  const host = $('editor');
  try {
    const base = new URL('/workspace/assets/vs/', location.origin).href;
    window.MonacoEnvironment = { getWorkerUrl: () => new URL('/workspace/assets/monaco-worker-bootstrap.js', location.origin).href };
    window.require.config({ paths: { vs: base.replace(/\/$/, '') } });
    monacoApi = await new Promise((resolve, reject) => window.require(['vs/editor/editor.main'], () => resolve(window.monaco), reject));
    monacoApi.editor.defineTheme('browser-runtime-dark', {
      base:'vs-dark',inherit:true,rules:[
        {token:'keyword',foreground:'9CC7F5'},{token:'string',foreground:'E3B477'},
        {token:'tag',foreground:'9CE3C4'},{token:'type',foreground:'9CE3C4'}
      ],
      colors:{'editor.background':'#101815','editor.foreground':'#E8F0EA','editorLineNumber.foreground':'#52675A','editorLineNumber.activeForeground':'#A8BBAE','editorCursor.foreground':'#9CE3C4','editor.selectionBackground':'#284635','editor.lineHighlightBackground':'#17231C'}
    });
    editor = monacoApi.editor.create(host,{value:'',language:'typescript',theme:'browser-runtime-dark',automaticLayout:true,minimap:{enabled:false},fontSize:13,lineHeight:21,scrollBeyondLastLine:false,padding:{top:14,bottom:18},wordWrap:'on',renderLineHighlight:'line'});
    editor.onDidChangeModelContent(scheduleSave);
    editor.addCommand(monacoApi.KeyMod.CtrlCmd|monacoApi.KeyCode.KeyS,()=>persistCurrent().then(()=>toast('Workspace saved')).catch(error=>toast('Save failed: '+error)));
  } catch (error) {
    host.hidden=true; $('editor-fallback').hidden=false;
    $('editor-fallback').addEventListener('input',scheduleSave);
    print('[Monaco unavailable; using the built-in text fallback] '+String(error)+'\r\n','\x1b[33m');
  }
}
function createTerminal() {
  terminal = new Terminal({convertEol:true,cursorBlink:true,fontSize:12,lineHeight:1.35,scrollback:3000,allowProposedApi:false,theme:{background:'#0c1410',foreground:'#d5e2d8',cursor:'#9ce3c4',selectionBackground:'#345744',black:'#0c1410',green:'#9ce3c4',yellow:'#e3b477',red:'#ef8b81',blue:'#9dbde0'}});
  fitAddon = new FitAddon(); terminal.loadAddon(fitAddon); terminal.open($('terminal-host'));
  terminal.onData(handleTerminalInput);
  requestAnimationFrame(()=>fitAddon.fit());
  new ResizeObserver(()=>fitAddon.fit()).observe($('terminal-host'));
}
function scheduleSave() {
  if (currentFile === 'package.json') dependenciesInstalled = false;
  $('file-save-state').textContent='Unsaved';
  clearTimeout(saveTimer); saveTimer=setTimeout(()=>persistCurrent().catch(error=>print('Save failed: '+error+'\r\n','\x1b[31m')),450);
}
async function persistCurrent() {
  if (!runtime) return;
  if (currentFile) await runtime.writeFile(currentFile,editorValue());
  await runtime.save('autosave');
  $('file-save-state').textContent='Saved';
}
function displayTree(paths) {
  const tree=$('file-tree'); tree.replaceChildren();
  $('file-count').textContent=String(paths.length);
  for (const path of paths) {
    const row=document.createElement('button'); row.type='button'; row.className='tree-row'+(path===currentFile?' active':'');
    const depth=document.createElement('span'); depth.className='tree-depth'; depth.style.setProperty('--depth',String(Math.max(0,path.split('/').length-1)));
    const ext=path.split('.').pop().toLowerCase();
    const icon=document.createElement('span'); icon.className='tree-file-icon '+ext; icon.textContent=({tsx:'TS',ts:'TS',jsx:'JS',js:'JS',css:'#',json:'{}',html:'<>',md:'M'})[ext]||'·';
    const label=document.createElement('span'); label.className='tree-file-name'; label.textContent=path;
    row.append(depth,icon,label); row.onclick=()=>openFile(path).catch(error=>toast(String(error))); tree.append(row);
  }
}
async function refreshFiles() {
  const files=await runtime.list();
  displayTree(files);
  if (!currentFile || !files.includes(currentFile)) {
    const preferred=starterName==='react'?'App.tsx':'index.html';
    await openFile(files.includes(preferred)?preferred:files[0]);
  }
}
async function openFile(path) {
  if (!path) return;
  await persistCurrent();
  currentFile=path;
  const source=await runtime.readText(path);
  if (editor) {
    const uri=monacoApi.Uri.parse('file:///workspace/'+path);
    let model=models.get(path);
    if (!model) { model=monacoApi.editor.createModel(source,languageFor(path),uri); models.set(path,model); }
    else if (model.getValue()!==source) model.setValue(source);
    editor.setModel(model); editor.focus();
  } else $('editor-fallback').value=source;
  $('editor-language').textContent=languageFor(path).toUpperCase();
  $('editor-tabs').replaceChildren();
  const tab=document.createElement('button'); tab.className='editor-tab active'; tab.type='button';
  const dot=document.createElement('span'); dot.className='tab-dot';
  const label=document.createElement('span'); label.textContent=path;
  tab.append(dot,label); $('editor-tabs').append(tab);
  $('file-save-state').textContent='Saved'; displayTree(await runtime.list());
  if (activeProcess?.status==='running') setStatus('Changes saved · Run to refresh');
  setMobileView('code');
}
async function createFile() {
  const path=validPath(prompt('New file path (for example src/App.tsx)','src/App.tsx'));
  if (!path) { toast('Choose a valid workspace path'); return; }
  await runtime.writeFile(path,''); await openFile(path); await refreshFiles(); toast('File created');
}
async function importFiles() {
  const input=$('import-input'); input.click();
}
async function acceptImport(event) {
  const selected=Array.from(event.target.files||[]); event.target.value='';
  let imported=0;
  for (const file of selected) {
    const path=validPath(file.webkitRelativePath||file.name);
    if (!path) continue;
    await runtime.writeFile(path,new Uint8Array(await file.arrayBuffer()));
    if (path === 'package.json') dependenciesInstalled = false;
    imported++;
  }
  await refreshFiles(); toast(imported+' file(s) imported');
}
async function downloadCurrentFile() {
  if (!currentFile) return;
  await persistCurrent();
  const value=await runtime.readText(currentFile);
  const url=URL.createObjectURL(new Blob([value],{type:'text/plain'}));
  const link=document.createElement('a'); link.href=url; link.download=currentFile.split('/').pop(); link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function runtimePath(raw) {
  if (typeof raw!=='string' || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) throw new Error('The preview requested an invalid local path');
  const segments=raw.split(/[?#]/,1)[0].split('/').slice(1);
  if (segments.some(segment => {
    try { const decoded=decodeURIComponent(segment); return decoded==='.' || decoded==='..' || decoded.includes('/') || decoded.includes('\\'); }
    catch { return true; }
  })) throw new Error('The preview requested an invalid local path');
  const path=new URL(raw,'http://runtime.local').pathname;
  if (!path.startsWith('/') || path.length>2048) throw new Error('The preview requested an invalid local path');
  return path;
}
async function getRuntimeResponse(port,path) {
  return runtime.request(port,runtimePath(path),'GET',20000);
}
function localAssetPath(raw,basePath) {
  const url=new URL(raw,'http://runtime.local'+basePath);
  if (url.origin!=='http://runtime.local' || url.username || url.password) throw new Error('External preview assets are disabled');
  return runtimePath(url.pathname);
}
async function renderPreview(port=previewPort,path='/') {
  try {
    setStatus('Building preview…');
    $('preview-state').textContent='Loading preview';
    const response=await getRuntimeResponse(port,path);
    if (response.status<200 || response.status>=300) throw new Error('Preview server returned HTTP '+response.status);
    const parser=new DOMParser();
    const doc=parser.parseFromString(String(response.body||''),'text/html');
    if (!doc.documentElement) throw new Error('Preview server did not return an HTML document');
    doc.querySelectorAll('base,meta[http-equiv="refresh"]').forEach(node=>node.remove());
    for (const link of [...doc.querySelectorAll('link[rel~="stylesheet"][href]')]) {
      const href=link.getAttribute('href')||'';
      const resource=await getRuntimeResponse(port,localAssetPath(href,path));
      if (resource.status<200 || resource.status>=300) throw new Error('Could not load preview stylesheet '+href);
      const style=doc.createElement('style'); style.textContent=String(resource.body||''); link.replaceWith(style);
    }
    for (const script of [...doc.querySelectorAll('script[src]')]) {
      const src=script.getAttribute('src')||'';
      const resource=await getRuntimeResponse(port,localAssetPath(src,path));
      if (resource.status<200 || resource.status>=300) throw new Error('Could not load preview script '+src);
      script.removeAttribute('src'); script.textContent=String(resource.body||'').replace(/<\/script/gi,'<\\/script');
    }
    const policy=doc.createElement('meta');
    policy.httpEquiv='Content-Security-Policy';
    policy.content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
    doc.head.prepend(policy);
    const html='<!doctype html>\n'+doc.documentElement.outerHTML;
    lastPreviewHtml=html;
    $('preview-frame').hidden=false; $('preview-empty').hidden=true;
    $('preview-frame').srcdoc=html;
    $('preview-url').textContent='localhost:'+port+(path==='/'?'':path);
    $('preview-port').textContent='Port '+port;
    $('preview-state').textContent='Live preview';
    setStatus('Running · localhost:'+port);
  } catch (error) {
    $('preview-state').textContent='Preview unavailable';
    setStatus('Preview error');
    print('[preview] '+(error instanceof Error?error.message:String(error))+'\r\n','\x1b[31m');
    toast('Preview unavailable: '+(error instanceof Error?error.message:String(error)));
  }
}
function registerPort(port) {
  if (!Number.isSafeInteger(port) || port<1 || port>65535) return;
  previewPort=port;
  $('preview-url').textContent='localhost:'+port;
  $('preview-port').textContent='Port '+port;
}
function attachOutput(process) {
  process.stdout.subscribe(chunk=>print(chunk));
  process.stderr.subscribe(chunk=>print(chunk,'\x1b[31m'));
}
function stopProcess(quiet=false) {
  if (activeProcess?.status==='running') activeProcess.kill();
  activeProcess=undefined;
  $('stop-project').disabled=true;
  $('run-project').disabled=false;
  $('run-project').querySelector('span').textContent='Run project';
  if (!quiet) { setStatus('Stopped'); print('[process stopped]\r\n','\x1b[33m'); }
}
async function runProject() {
  if (!runtime) return;
  await persistCurrent();
  stopProcess(true);
  logLines.length=0; $('output-host').textContent=''; terminal.clear();
  setMobileView('terminal'); setDock('terminal');
  $('run-project').disabled=true; $('stop-project').disabled=true;
  setStatus(dependenciesInstalled ? 'Restarting project…' : 'Installing project dependencies…');
  if (!dependenciesInstalled) {
    setStatus('Installing project dependencies…');
    print('Browser Runtime · installing project dependencies\r\n','\x1b[38;2;156;227;196m');
    const install=runtime.exec('npm',['install'],{timeoutMs:180000});
    activeProcess=install; attachOutput(install);
    $('stop-project').disabled=false;
    const installed=await install.wait();
    if (activeProcess!==install && installed.status==='cancelled') return;
    if (installed.status!=='completed' || installed.exitCode!==0) {
      activeProcess=undefined; $('run-project').disabled=false; $('stop-project').disabled=true;
      setStatus('Dependency installation failed');
      print('[install '+installed.status+' · exit '+installed.exitCode+']\r\n','\x1b[31m');
      return;
    }
    if (activeProcess!==install) return;
    activeProcess=undefined; dependenciesInstalled=true;
    print('\r\nDependencies ready. Starting project…\r\n','\x1b[38;2;156;227;196m');
  }
  const server=runtime.exec('npm',['start'],{timeoutMs:300000});
  activeProcess=server; attachOutput(server);
  $('run-project').disabled=false; $('run-project').querySelector('span').textContent='Restart'; $('stop-project').disabled=false;
  setStatus('Starting project…');
  void server.wait().then(result=>{
    if (activeProcess===server) {
      activeProcess=undefined; $('stop-project').disabled=true;
      $('run-project').querySelector('span').textContent='Run project';
      setStatus(result.status==='completed'?'Process completed':'Process stopped');
      print('\r\n[process '+result.status+' · exit '+result.exitCode+']\r\n',result.status==='completed'?'':'\x1b[31m');
    }
  });
  try {
    await runtime.waitForPort(3000,45000);
    if (activeProcess===server) await renderPreview(3000);
  } catch (error) {
    if (activeProcess===server) {
      setStatus('App is running · no preview port yet');
      print('[preview] '+String(error)+'\r\n','\x1b[33m');
    }
  }
}
async function runNpmCommand(args) {
  const process=runtime.exec('npm',args,{timeoutMs:180000});
  activeProcess=process; attachOutput(process);
  const result=await process.wait();
  if (activeProcess===process) activeProcess=undefined;
  if (args[0] === 'install' && result.status === 'completed' && result.exitCode === 0) dependenciesInstalled=true;
  print('\r\n[npm '+result.status+' · exit '+result.exitCode+']\r\n');
  return result;
}
async function executeTerminalCommand(line) {
  const command=line.trim();
  if (!command) return;
  history.push(command); historyIndex=history.length;
  if (command==='clear') { terminal.clear(); logLines.length=0; $('output-host').textContent=''; return; }
  if (command==='help') { print('Commands: help, run, stop, pwd, ls, cat <file>, mkdir <dir>, touch <file>, rm <file>, npm install, npm start\r\n'); return; }
  if (command==='run') { await runProject(); return; }
  if (command==='stop') { stopProcess(); return; }
  if (command==='npm install' || command==='npm i') {
    if (activeProcess?.status==='running') stopProcess(true);
    await runNpmCommand(['install']); return;
  }
  if (command==='npm start' || command==='npm run start') { await runProject(); return; }
  if (command==='node server.js') {
    const process=runtime.exec('node',['server.js'],{timeoutMs:300000}); activeProcess=process; attachOutput(process);
    $('stop-project').disabled=false;
    void process.wait().then(result=>{if(activeProcess===process){activeProcess=undefined;$('stop-project').disabled=true;setStatus('Process '+result.status);}});
    try { await runtime.waitForPort(3000,30000); await renderPreview(3000); } catch(error) { print(String(error)+'\r\n','\x1b[31m'); }
    return;
  }
  const result=await runtime.shell(command);
  if (result.stdout) print(result.stdout);
  if (result.stderr) print(result.stderr,'\x1b[31m');
  if (result.status!=='completed') print('[command '+result.status+' · exit '+result.exitCode+']\r\n','\x1b[33m');
}

function handleTerminalInput(data) {
  if (data==='\x03') { terminal.write('^C'); stopProcess(); promptTerminal(); return; }
  if (data==='\r') {
    const command=terminalLine; terminalLine=''; terminal.write('\r\n');
    executeTerminalCommand(command).catch(error=>print(String(error)+'\r\n','\x1b[31m')).finally(promptTerminal);
    return;
  }
  if (data==='\x7f') {
    if (terminalLine.length) { terminalLine=terminalLine.slice(0,-1); terminal.write('\b \b'); }
    return;
  }
  if (data==='\x1b[A') { if (historyIndex>0) historyIndex--; terminalLine=history[historyIndex]||''; terminal.write('\r\x1b[2K~/northstar-starter $ '+terminalLine); return; }
  if (data==='\x1b[B') { if (historyIndex<history.length) historyIndex++; terminalLine=history[historyIndex]||''; terminal.write('\r\x1b[2K~/northstar-starter $ '+terminalLine); return; }
  if (data && !data.startsWith('\x1b') && !data.startsWith('\x03') && !data.startsWith('\x04')) {
    const printable=[...data].filter(char=>char>=' ' && char!=='\x7f').join('');
    if (printable) { terminalLine+=printable; terminal.write(printable); }
  }
}
function wireControls() {
  $('run-project').addEventListener('click',()=>runProject().catch(error=>{print(String(error)+'\r\n','\x1b[31m');setStatus('Run failed');}));
  $('empty-run').addEventListener('click',()=>runProject().catch(error=>toast(String(error))));
  $('stop-project').addEventListener('click',()=>stopProcess());
  $('save-project').addEventListener('click',()=>persistCurrent().then(()=>toast('Workspace saved in this browser')).catch(error=>toast('Save failed: '+error)));
  $('share-project').addEventListener('click',async()=>{
    try { await navigator.clipboard.writeText(location.href); toast('Workspace link copied · project files stay on this browser'); }
    catch { toast('Copy unavailable in this browser'); }
  });
  $('starter-select').value=starterName;
  $('starter-select').addEventListener('change',event=>{
    const next=new URL(location.href); next.searchParams.set('starter',event.target.value); location.href=next.href;
  });
  $('new-file').addEventListener('click',()=>createFile().catch(error=>toast(String(error))));
  $('import-files').addEventListener('click',importFiles);
  $('import-input').addEventListener('change',event=>acceptImport(event).catch(error=>toast('Import failed: '+error)));
  $('download-file').addEventListener('click',()=>downloadCurrentFile().catch(error=>toast('Download failed: '+error)));
  $('clear-terminal').addEventListener('click',()=>{terminal.clear();logLines.length=0;$('output-host').textContent='';promptTerminal();});
  document.querySelectorAll('.mobile-nav [data-mobile-view]').forEach(button=>button.addEventListener('click',()=>setMobileView(button.dataset.mobileView)));
  document.querySelectorAll('.dock-tab').forEach(button=>button.addEventListener('click',()=>setDock(button.dataset.dock)));
  document.querySelectorAll('.activity-button[data-view]').forEach(button=>button.addEventListener('click',()=>{
    if (button.dataset.view==='files') setMobileView('files');
    else toast('This workspace view is not enabled in this public build');
  }));
  $('preview-reload').addEventListener('click',()=>lastPreviewHtml?renderPreview(previewPort):toast('Run the project to start its preview'));
  $('preview-back').addEventListener('click',()=>lastPreviewHtml?renderPreview(previewPort,'/'):toast('No preview history yet'));
  window.addEventListener('keydown',event=>{
    if ((event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='s') { event.preventDefault(); persistCurrent().then(()=>toast('Workspace saved')).catch(error=>toast(String(error))); }
    if ((event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='k') { event.preventDefault(); $('new-file').focus(); }
  });
}
async function initializeRuntime() {
  setStatus('Starting Browser Runtime…');
  runtime=await BrowserRuntime.create({
    workspaceId,
    maxProcesses:8,
    maxOutputChars:1_000_000,
    timeoutMs:120000,
    npmTimeoutMs:180000
  });
  const restored=await runtime.load('autosave').catch(()=>false);
  if (!restored || !(await runtime.list()).length) {
    for (const [path,contents] of Object.entries(templates[starterName])) await runtime.writeFile(path,contents);
    await runtime.save('autosave');
  }
  portOff=runtime.onPort(registerPort);
  await refreshFiles();
  $('project-name').textContent=starterName==='react'?'northstar-starter':'vanilla-starter';
  $('project-card-title').textContent=$('project-name').textContent;
  $('run-project').disabled=false;
  setStatus('Ready · saved locally');
  print('Browser Runtime terminal · browser-backed workspace\r\n','\x1b[38;2;156;227;196m');
  print('Type help to see supported commands. Project files remain in this browser.\r\n');
  promptTerminal();
}
function showFatalError(error) {
  const message=error instanceof Error?error.message:String(error);
  setStatus('Workspace unavailable');
  print('[workspace] '+message+'\r\n','\x1b[31m');
  $('file-tree').textContent='The workspace could not start. Reload this page to try again.';
  toast(message);
}
async function start() {
  wireControls();
  createTerminal();
  setDock('terminal');
  await initializeEditor();
  try { await initializeRuntime(); } catch(error) { showFatalError(error); }
}
window.addEventListener('pagehide',()=>{
  clearTimeout(saveTimer); portOff?.();
  if (activeProcess?.status==='running') activeProcess.kill();
  runtime?.dispose();
  for (const model of models.values()) model.dispose();
});
void start();
