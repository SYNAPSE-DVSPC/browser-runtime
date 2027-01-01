import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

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

test('Browser Runtime diagnostics bootstrap is injected before starter application scripts', () => {
  const ideMain = fs.readFileSync(path.resolve('ide/main.js'), 'utf8');
  assert.ok(ideMain.includes('const headOpening = body.match(/<head[^>]*>/i);'));
  assert.ok(ideMain.includes('body.replace(headOpening[0], headOpening[0] + injected)'));
  assert.ok(ideMain.includes("body.includes('data-browser-runtime-diagnostics-v1')"));
});
