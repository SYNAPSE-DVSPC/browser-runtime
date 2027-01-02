import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const patcher = path.resolve('scripts/patch-vivari-preview.mjs');

test('Vivari preview patch injects the v1 diagnostics bootstrap once and remains idempotent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vivari-diagnostics-'));
  const file = path.join(dir, 'sw.js');
  try {
    fs.writeFileSync(file, `function injectWsShim(html, keepPrefix, devtools) {\n  const flag = keepPrefix ? '<script></script>' : '';\n  const tag =\n    flag +\n    '<script>window.__vvNet={};</script>' +\n    (devtools ? '<script>window.chobitsu={};</script>' : '');\n  return html + tag;\n}\n`);
    const run = () => spawnSync(process.execPath, [patcher, file], { encoding: 'utf8' });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const once = fs.readFileSync(file, 'utf8');
    assert.equal((once.match(/BROWSER_RUNTIME_DIAGNOSTICS_V1/g) || []).length, 1);
    assert.equal((once.match(/const diagnosticTag =/g) || []).length, 1);
    assert.ok(once.includes('browser-runtime-diagnostics-v1'));
    assert.ok(once.includes("data.type !== 'browser-runtime-diagnostics-handshake'"));
    assert.ok(once.includes('parent.postMessage(payload, targetOrigin)'));
    assert.ok(once.includes('unhandledrejection'));
    assert.ok(once.includes("'securitypolicyviolation'"));
    assert.ok(once.includes('nativeFetch'));
    assert.ok(!/postMessage\([^;]*,\s*['"]\*['"]\s*\)/.test(once));
    const checked = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
    const second = run();
    assert.equal(second.status, 0, second.stderr);
    assert.ok(second.stdout.includes('already installed'));
    assert.equal(fs.readFileSync(file, 'utf8'), once, 'a repeated setup must not duplicate the injection');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('Vivari preview buffers startup diagnostics until the authenticated handshake', () => {
  const patcherSource = fs.readFileSync(patcher, 'utf8');
  const marker = 'const bootstrap = String.raw`';
  const start = patcherSource.indexOf(marker);
  const bodyStart = start + marker.length;
  const end = patcherSource.indexOf('`;\n\nconst anchor', bodyStart);
  assert.ok(start >= 0 && end > bodyStart, 'the patcher must expose its injected diagnostics bootstrap');
  const markup = patcherSource.slice(bodyStart, end);
  const script = markup.slice(markup.indexOf('>') + 1, markup.lastIndexOf('</script>'));

  const listeners = new Map();
  const messages = [];
  const parent = { postMessage: (data, origin) => messages.push({ data, origin }) };
  class TestXHR {
    addEventListener() {}
    open() {}
    send() {}
  }
  const testConsole = Object.fromEntries(
    ['debug', 'log', 'info', 'warn', 'error', 'trace', 'assert', 'table']
      .map(method => [method, () => {}]),
  );
  const window = {};
  const context = {
    window,
    parent,
    location: new URL('http://127.0.0.1:5173/'),
    URL,
    WeakMap,
    Array,
    Object,
    String,
    Number,
    JSON,
    Date,
    Reflect,
    Error,
    XMLHttpRequest: TestXHR,
    console: testConsole,
    addEventListener: (name, listener) => listeners.set(name, listener),
  };

  vm.runInNewContext(script, context, { timeout: 1_000 });
  const state = window.__browserRuntimeDiagnostics;
  assert.equal(state.initialized, true);
  assert.equal(state.connected, false);

  context.console.log('startup from app');
  listeners.get('error')?.({
    target: window,
    message: 'startup app error',
    error: new Error('startup app error'),
  });
  assert.equal(state.consoleCalls, 1);
  assert.equal(state.errorEvents, 1);
  assert.equal(state.pending, 3);
  assert.equal(state.posted, 0);
  assert.equal(messages.length, 0, 'startup diagnostics must not post before authentication');

  const session = '12345678-1234-1234-1234-123456789abc';
  const handshake = {
    type: 'browser-runtime-diagnostics-handshake',
    version: 1,
    session,
  };
  listeners.get('message')?.({
    source: {},
    origin: 'http://127.0.0.1:8080',
    data: handshake,
  });
  assert.equal(state.connected, false, 'a different source window cannot authenticate the channel');
  assert.equal(state.pending, 3);
  assert.equal(messages.length, 0);

  const parentOrigin = 'http://127.0.0.1:8080';
  listeners.get('message')?.({ source: parent, origin: parentOrigin, data: handshake });
  assert.equal(state.connected, true);
  assert.equal(state.pending, 0);
  assert.equal(state.posted, 4, 'three queued diagnostics and one connection event must be delivered');

  const delivered = messages.map(({ data, origin }) => {
    assert.equal(origin, parentOrigin, 'diagnostics must target only the authenticated parent origin');
    assert.equal(data.session, session, 'queued events must be bound to the authenticated session');
    return data;
  });
  assert.ok(delivered.some(event => event.message === 'Vivari browser diagnostics installed' && event.category === 'lifecycle'));
  assert.ok(delivered.some(event => event.message === 'startup from app' && event.level === 'log'));
  assert.ok(delivered.some(event => event.message === 'startup app error' && event.level === 'error'));
  assert.ok(delivered.some(event => event.message === 'Vivari preview diagnostic channel connected'));
  assert.ok(!messages.some(({ origin }) => origin === '*'), 'wildcard postMessage is forbidden');
});

test('Vivari setup patches the canonical worker before mirroring the preview worker', () => {
  const setup = fs.readFileSync(path.resolve('scripts/setup-vivari.sh'), 'utf8');
  const server = fs.readFileSync(path.resolve('ide/serve.py'), 'utf8');
  const canonicalResolver = server.indexOf("os.path.join(ROOT, '.vivari', 'sw.js')");
  const previewResolver = server.indexOf("os.path.join(ROOT, '.vivari', 'preview', 'sw.js')");
  const canonicalPatch = setup.indexOf('node ../scripts/patch-vivari-preview.mjs ./sw.js');
  const previewMirror = setup.indexOf('cp -f sw.js preview/sw.js');
  assert.ok(canonicalResolver >= 0 && previewResolver > canonicalResolver,
    'the IDE serves .vivari/sw.js before the preview fallback');
  assert.ok(canonicalPatch >= 0 && previewMirror > canonicalPatch,
    'the worker served by the IDE must be patched before its preview copy is made');
  assert.ok(!setup.includes('patch-vivari-preview.mjs preview/sw.js'),
    'do not patch only the non-canonical fallback copy');
});

test('Browser Runtime diagnostics bootstrap is injected before starter application scripts', () => {
  const ideMain = fs.readFileSync(path.resolve('ide/main.js'), 'utf8');
  assert.ok(ideMain.includes('const headOpening = body.match(/<head[^>]*>/i);'));
  assert.ok(ideMain.includes('body.replace(headOpening[0], headOpening[0] + injected)'));
  assert.ok(ideMain.includes("body.includes('data-browser-runtime-diagnostics-v1')"));
});


test('local integration preparation replaces a stale worker with the patched pinned worker', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vivari-prepare-'));
  const root = path.join(dir, '.vivari');
  const vendor = path.join(root, 'node_modules', '@vivari', 'core', 'dist', 'assets', 'sw.js');
  const canonical = path.join(root, 'sw.js');
  const preview = path.join(root, 'preview', 'sw.js');
  const helper = path.resolve('scripts/ensure-vivari-preview.mjs');
  const fixture = `function injectWsShim(html, keepPrefix, devtools) {
  const flag = keepPrefix ? '<script></script>' : '';
  const tag =
    flag +
    '<script>window.__vvNet={};</script>' +
    (devtools ? '<script>window.chobitsu={};</script>' : '');
  return html + tag;
}
`;
  try {
    fs.mkdirSync(path.dirname(vendor), { recursive: true });
    fs.mkdirSync(path.dirname(preview), { recursive: true });
    fs.writeFileSync(vendor, fixture);
    fs.writeFileSync(canonical, 'stale local worker');
    fs.writeFileSync(preview, 'stale preview worker');

    const result = spawnSync(process.execPath, [helper], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const prepared = fs.readFileSync(canonical, 'utf8');
    assert.ok(prepared.includes('BROWSER_RUNTIME_DIAGNOSTICS_V1'));
    assert.ok(prepared.includes('maxPendingDiagnostics = 100'));
    assert.ok(prepared.includes('pendingDiagnostics.splice(0)'));
    assert.ok(prepared.includes('parent.postMessage(payload, targetOrigin)'));
    const bootstrapStart = prepared.indexOf('data-browser-runtime-diagnostics-v1');
    const bootstrapEnd = prepared.indexOf('</script>', bootstrapStart);
    assert.ok(bootstrapStart >= 0 && bootstrapEnd > bootstrapStart);
    assert.ok(!/postMessage\([^;]*,\s*['"]\*['"]\s*\)/.test(prepared.slice(bootstrapStart, bootstrapEnd)));
    assert.equal(fs.readFileSync(preview, 'utf8'), prepared,
      'the fallback worker must exactly match the canonical worker served by the IDE');
    assert.match(result.stdout, /refreshed from the pinned vendor worker/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local release integration always refreshes Vivari before browser tests', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.ok(pkg.scripts['test:integration'].startsWith('node scripts/ensure-vivari-preview.mjs &&'));
  assert.match(pkg.scripts['test:release'], /npm run test:integration/);
  assert.match(pkg.scripts.prepublishOnly, /npm run test:release/);
});
