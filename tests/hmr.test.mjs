import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HMRManager, BrowserRuntime, connectHMRClient } from '../dist/index.js';

function workspace(initial = {}) {
  const files = new Map(Object.entries(initial));
  const watchers = new Set();
  return {
    list: () => [...files.keys()],
    readText: path => {
      if (!files.has(path)) throw new Error('not found: ' + path);
      return files.get(path);
    },
    watch(listener) { watchers.add(listener); return () => watchers.delete(listener); },
    write(path, content) { files.set(path, content); for (const listener of [...watchers]) listener(path); },
    delete(path) { files.delete(path); for (const listener of [...watchers]) listener(path); },
    replaceAll(next) { files.clear(); for (const [path, content] of Object.entries(next)) files.set(path, content); for (const listener of [...watchers]) listener('/'); },
  };
}

test('HMR builds reverse dependency graph and delegates accepted updates to adapters', async () => {
  const project = workspace({
    'src/main.ts': "import { view } from './view.js'; console.log(view)",
    'src/view.ts': "import { model } from './model.js'; export const view = model",
    'src/model.ts': 'export const model = 1',
  });
  const manager = new HMRManager(project, { debounceMs: 20, adapter: { id: 'fixture-hmr', apply: () => true } });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const received = new Promise(resolve => manager.subscribe(resolve));
    project.write('src/model.ts', 'export const model = 2');
    await manager.flush();
    const change = await received;
    assert.equal(change.kind, 'update');
    assert.equal(change.reason, 'adapter:fixture-hmr');
    assert.deepEqual(change.changes, [{ path: 'src/model.ts', type: 'changed' }]);
    assert.deepEqual(change.affectedModules, ['src/main.ts', 'src/model.ts', 'src/view.ts']);
  } finally { manager.close(); }
});

test('HMR falls back to full reload when no adapter confirms an in-place update', async () => {
  const project = workspace({ 'main.js': "import './child.js'", 'child.js': 'export const value = 1' });
  const manager = new HMRManager(project, { debounceMs: 20 });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const received = new Promise(resolve => manager.subscribe(resolve));
    project.write('child.js', 'export const value = 2');
    await manager.flush();
    const change = await received;
    assert.equal(change.kind, 'reload');
    assert.equal(change.reason, 'no-compatible-hot-update-adapter');
    assert.ok(change.affectedModules.includes('main.js'));
  } finally { manager.close(); }
});

test('HMR classifies added and deleted files and ignores generated dependency trees', async () => {
  const project = workspace({ 'src/main.js': 'console.log(1)' });
  const manager = new HMRManager(project, { debounceMs: 20 });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const changes = [];
    manager.subscribe(change => changes.push(change));
    project.write('node_modules/pkg/index.js', 'generated');
    await manager.flush();
    assert.equal(changes.length, 0);
    project.write('src/new.js', 'export const x = 1');
    await manager.flush();
    project.delete('src/new.js');
    await manager.flush();
    assert.equal(changes[0].changes[0].type, 'added');
    assert.equal(changes[1].changes[0].type, 'deleted');
  } finally { manager.close(); }
});

test('BrowserRuntime createHMR observes editor-style file mutations and closes with runtime', async () => {
  const runtime = await BrowserRuntime.create();
  const manager = runtime.createHMR({ debounceMs: 20 });
  try {
    await runtime.writeFile('main.js', 'console.log(1)');
    await manager.flush();
    const received = new Promise(resolve => manager.subscribe(resolve));
    await runtime.writeFile('main.js', 'console.log(2)');
    await manager.flush();
    assert.equal((await received).kind, 'reload');
  } finally {
    await runtime.dispose();
    assert.throws(() => manager.subscribe(() => {}), /closed/);
  }
});



test('HMR treats workspace restore as a full change and detects additions and removals', async () => {
  const project = workspace({ 'main.js': 'console.log(1)', 'old.css': 'body{}' });
  const manager = new HMRManager(project, { debounceMs: 20 });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const received = new Promise(resolve => manager.subscribe(resolve));
    project.replaceAll({ 'main.js': 'console.log(2)', 'new.js': 'console.log(3)' });
    await manager.flush();
    const change = await received;
    assert.equal(change.kind, 'reload');
    assert.deepEqual(change.changes, [
      { path: 'main.js', type: 'changed' },
      { path: 'new.js', type: 'added' },
      { path: 'old.css', type: 'deleted' },
    ]);
  } finally { manager.close(); }
});

test('HMR applies linked stylesheet changes without forcing a page reload', async () => {
  const project = workspace({ 'index.html': '<link rel="stylesheet" href="/style.css">', 'style.css': 'body{color:black}' });
  const manager = new HMRManager(project, { debounceMs: 20 });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const received = new Promise(resolve => manager.subscribe(resolve));
    project.write('style.css', 'body{color:navy}');
    await manager.flush();
    const change = await received;
    assert.equal(change.kind, 'update');
    assert.equal(change.reason, 'built-in-css-hmr');
  } finally { manager.close(); }
});

test('browser HMR client reloads when an adapter cannot apply an update', async () => {
  const listeners = new Set();
  const sent = [];
  const port = {
    postMessage: message => sent.push(message),
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    start() {},
    close() {},
  };
  const reloaded = [];
  const off = connectHMRClient(port, { applyUpdate: () => false, reload: change => reloaded.push(change.sequence) });
  const change = { protocol: 'browser-runtime/hmr', version: 1, sequence: 7, kind: 'update', changes: [], affectedModules: [], reason: '', timestamp: Date.now() };
  for (const listener of listeners) listener({ data: change });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(reloaded, [7]);
  assert.equal(sent[0].type, 'ready');
  off();
});
