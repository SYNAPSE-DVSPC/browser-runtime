import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker, MessageChannel } from 'node:worker_threads';
import { Script } from 'node:vm';
import * as sdk from '../dist/index.js';
const { BrowserRuntime, WorkerJsEngine, DevLog, agentTools, previewHook, VivariRuntime, PythonServer } = sdk;

const workerFactory = main => {
  const channel = new MessageChannel();
  const worker = new Worker(`const {parentPort}=require('node:worker_threads');parentPort.once('message',m=>(${main})({post:v=>m.port.postMessage(v),on:f=>m.port.on('message',f)}))`, { eval: true });
  worker.postMessage({ port: channel.port2 }, [channel.port2]);
  return {
    post: value => channel.port1.postMessage(value),
    onMessage: listener => channel.port1.on('message', listener),
    onError: listener => worker.on('error', error => listener(error.stack)),
    terminate: () => { channel.port1.close(); void worker.terminate(); },
  };
};
const makeRuntime = () => BrowserRuntime.create({ engine: new WorkerJsEngine(workerFactory), timeoutMs: 5000 });

const credentials = [
  'object-api-key-value',
  'json-password-value',
  'basic-auth-value',
  'nested-refresh-value',
  'custom-auth-scheme-value',
  'error-object-api-key-value',
  'error-nested-secret-value',
];

test('PythonServer exposes bounded, stage-aware startup timeouts', async () => {
  const originalWorker = globalThis.Worker;
  const originalLocation = globalThis.location;
  const trace = [];
  class HangingWorker {
    onmessage = null;
    onerror = null;
    postMessage() {
      queueMicrotask(() => this.onmessage?.({ data: { progress: 'Loading the Pyodide module' } }));
    }
    terminate() {}
  }
  globalThis.Worker = HangingWorker;
  globalThis.location = { href: 'https://runtime.example/' };
  try {
    await assert.rejects(
      PythonServer.start('print(1)', { packages: [], startupTimeoutMs: 1_000, log: line => trace.push(line) }),
      /PythonServer request timed out after 1000 ms.*last startup stage: Loading the Pyodide module/,
    );
    assert.ok(trace.some(line => line.includes('Loading the Pyodide module')), 'startup progress reaches the host logger');
    await assert.rejects(
      PythonServer.start('print(1)', { packages: [], startupTimeoutMs: 999 }),
      /startupTimeoutMs must be an integer between 1000 and 900000/,
    );
  } finally {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
    if (originalLocation === undefined) delete globalThis.location;
    else globalThis.location = originalLocation;
  }
});

test('diagnostic redaction sanitizes object properties, JSON strings and Basic authorization', () => {
  const log = new DevLog();
  log.add('preview', 'error', `payload {"password":"${credentials[1]}"} Authorization: Basic ${credentials[2]}`, 1, {
    details: {
      apiKey: credentials[0],
      Nested: [{ RefreshToken: credentials[3] }],
      headers: { authorization: `Basic ${credentials[2]}` },
    },
    stack: `Error: password=${credentials[1]}`,
  });
  const extendedError = new Error('operation failed');
  Object.assign(extendedError, { apiKey: credentials[5], context: { secret: credentials[6] } });
  log.add('preview', 'error', 'Authorization: CustomScheme custom-auth-scheme-value', 2, { details: extendedError });
  const serialized = JSON.stringify(log.read({}).entries);
  for (const credential of credentials) assert.ok(!serialized.includes(credential), `diagnostic output must not contain ${credential}`);
  assert.match(serialized, /\[redacted\]/);
});


test('IDE-injected preview diagnostics redact credential strings and Error properties before relay', () => {
  const markup = sdk.previewDiagnosticsScript({
    session: '12345678-1234-1234-1234-123456789abc',
    parentOrigin: 'https://trusted.example',
  });
  const match = markup.match(/^<script[^>]*>([\s\S]*)<\/script>$/);
  assert.ok(match, 'diagnostics bootstrap is a script tag');
  const listeners = new Map();
  const relayed = [];
  const xhr = class {
    open() {}
    send() {}
    addEventListener() {}
  };
  const context = {
    window: {},
    parent: { postMessage: payload => relayed.push(payload) },
    location: { href: 'https://preview.example/' },
    URL,
    XMLHttpRequest: xhr,
    console: Object.fromEntries(['debug', 'log', 'info', 'warn', 'error', 'trace', 'assert', 'table'].map(method => [method, () => {}])),
    addEventListener(type, callback) { listeners.set(type, callback); },
  };
  new Script(match[1]).runInNewContext(context);
  const error = new Error('diagnostic failure password=ide-error-password-value');
  Object.assign(error, { apiKey: 'ide-error-api-key-value', context: { refreshToken: 'ide-error-refresh-token-value' } });
  context.console.log('Authorization: CustomScheme ide-custom-auth-value');
  context.console.error(error);
  const serialized = JSON.stringify(relayed);
  for (const secret of ['ide-error-password-value', 'ide-error-api-key-value', 'ide-error-refresh-token-value', 'ide-custom-auth-value']) {
    assert.ok(!serialized.includes(secret), 'IDE preview diagnostics must redact ' + secret);
  }
});

test('diagnostic_feed paginates 250 retained entries oldest-unread first without loss', async () => {
  const log = new DevLog({ maxEntries: 500 });
  for (let index = 1; index <= 250; index++) log.add('preview', index === 1 ? 'error' : 'log', `entry-${index}`);
  const runtime = {
    list: () => [], readText: () => '', writeFile() {},
    exec: () => ({ wait: async () => ({ exitCode: 0 }) }), request: async () => ({}), inspect: () => ({}),
  };
  const tools = agentTools(runtime, log);
  const received = [];
  let after = 0;
  for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
    const page = await tools.call('diagnostic_feed', { after, limit: 100 });
    received.push(...page.entries.map(entry => entry.seq));
    assert.equal(page.truncated, false, 'another page is not truncation');
    after = page.nextAfter;
  }
  assert.deepEqual(received, Array.from({ length: 250 }, (_, index) => index + 1));
  assert.equal(new Set(received).size, 250, 'pages must not duplicate entries');
  const evicted = new DevLog({ maxEntries: 2 });
  evicted.add('preview', 'error', 'gone-1'); evicted.add('preview', 'log', 'gone-2'); evicted.add('preview', 'log', 'retained');
  assert.equal(evicted.read({ after: 0, limit: 1 }).truncated, true, 'truncated only when entries after the cursor have been evicted');
});

test('previewHook requires the configured exact parent origin and buffers pre-handshake events', () => {
  assert.equal(typeof sdk.previewHookForParent, 'function', 'the exported hook needs an explicit trusted-parent-origin factory');
  if (typeof sdk.previewHookForParent !== 'function') return;
  const html = sdk.previewHookForParent('https://trusted.example');
  const match = html.match(/^<script[^>]*>([\s\S]*)<\/script>$/);
  assert.ok(match, 'trusted preview hook is a self-contained script tag');
  assert.doesNotThrow(() => new Script(match[1]));
  assert.match(match[1], /event\.origin\s*!==\s*trustedOrigin/);
  assert.match(match[1], /pendingDiagnostics\.splice\(0\)/);
  assert.match(match[1], /maxPendingDiagnostics\s*=\s*100/);
  assert.doesNotMatch(match[1], /postMessage\([^;]*,\s*['"]\*['"]\s*\)/);
  assert.throws(() => sdk.previewHookForParent('https://trusted.example/path'), /exact HTTP\(S\) origin/);
  assert.throws(() => sdk.previewHookForParent('javascript:alert(1)'), /exact HTTP\(S\) origin/);
  assert.ok(!previewHook.includes('targetOrigin=e.origin'), 'the legacy default hook must not trust an arbitrary embedding parent');

  const listeners = new Map();
  const relayed = [];
  const parent = { postMessage: payload => relayed.push(payload) };
  const window = {};
  const context = {
    window,
    parent,
    location: { href: 'https://preview.example/' },
    console: {
      debug() {}, log() {}, info() {}, warn() {}, error() {},
    },
    addEventListener(type, callback) {
      const group = listeners.get(type) ?? [];
      group.push(callback);
      listeners.set(type, group);
    },
  };
  new Script(match[1]).runInNewContext(context);
  context.console.log('startup log marker');
  context.console.log('json credential', '{"password":"json-secret-061"}');
  context.console.log('object credential', { apiKey: 'object-secret-061', nested: [{ RefreshToken: 'nested-secret-061' }] });
  context.console.log('Authorization: Basic YmFzaWMtc2VjcmV0LTA2MQ==');
  context.console.log('Authorization: CustomScheme custom-auth-scheme-value');
  const loggedError = new Error('diagnostic error object');
  Object.assign(loggedError, { apiKey: 'error-object-api-key-value', context: { secret: 'error-nested-secret-value' } });
  context.console.error(loggedError);
  listeners.get('error')[0]({
    target: window,
    message: 'startup thrown marker',
    filename: 'https://preview.example/app.js',
    lineno: 9,
    colno: 3,
    error: { stack: 'Error: startup thrown marker password=error-password-061' },
  });
  const handshake = { type: 'browser-runtime-diagnostics-handshake', version: 1, session: 'trusted-session-061' };
  listeners.get('message')[0]({ source: parent, origin: 'https://evil.example', data: handshake });
  listeners.get('message')[0]({ source: {}, origin: 'https://trusted.example', data: handshake });
  assert.equal(relayed.length, 0, 'invalid origins and non-parent sources must not flush buffered diagnostics');
  assert.ok(window.__browserRuntimeDiagnostics.pending >= 5);
  listeners.get('message')[0]({ source: parent, origin: 'https://trusted.example', data: handshake });
  context.console.log('post handshake log marker');
  const serialized = JSON.stringify(relayed);
  for (const secret of ['json-secret-061', 'object-secret-061', 'nested-secret-061', 'YmFzaWMtc2VjcmV0LTA2MQ==',
    'custom-auth-scheme-value', 'error-object-api-key-value', 'error-nested-secret-value', 'error-password-061']) {
    assert.ok(!serialized.includes(secret), 'preview hook must redact ' + secret + ' before postMessage');
  }
  const messages = relayed.map(item => item.message);
  assert.ok(messages.some(message => message.includes('startup log marker')));
  assert.ok(messages.some(message => message.includes('startup thrown marker')));
  assert.ok(messages.some(message => message.includes('post handshake log marker')));
  assert.ok(messages.findIndex(message => message.includes('startup log marker')) < messages.findIndex(message => message.includes('startup thrown marker')));
});

test('WorkerJsEngine request streams support async iteration, multiple chunks and empty bodies', async () => {
  const runtime = await makeRuntime();
  runtime.fs.writeFile('/workspace/server.js', `
    const http = require('http');
    http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk.toString());
      res.end(JSON.stringify({ chunks, body: chunks.join('') }));
    }).listen(3411);
  `);
  const server = runtime.exec('node', ['server.js']);
  try {
    await runtime.waitForPort(3411);
    const body = {
      async *[Symbol.asyncIterator]() {
        yield 'first-';
        await Promise.resolve();
        yield new TextEncoder().encode('second');
        yield '-third';
      },
    };
    const streamed = await runtime.request(3411, '/', { method: 'POST', body });
    assert.deepEqual(JSON.parse(streamed.body), { chunks: ['first-', 'second', '-third'], body: 'first-second-third' });
    const empty = await runtime.request(3411, '/', { method: 'POST', body: '' });
    assert.deepEqual(JSON.parse(empty.body), { chunks: [], body: '' });
    const json = await runtime.request(3411, '/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"ok":true}' });
    assert.deepEqual(JSON.parse(json.body), { chunks: ['{"ok":true}'], body: '{"ok":true}' });
    const slowBody = {
      async *[Symbol.asyncIterator]() {
        yield 'slow-';
        await new Promise(resolve => setTimeout(resolve, 60));
        yield 'body';
      },
    };
    await assert.rejects(runtime.request(3411, '/', { method: 'POST', body: slowBody, timeoutMs: 10 }), /request timed out after 10 ms/);
  } finally {
    server.kill();
    await runtime.dispose();
  }
});


test('Vivari diagnostic callbacks redact credential-bearing messages and details', () => {
  const diagnostics = [];
  const vm = {
    fs: { mkdir: async () => {} },
    on: () => () => {},
    previewUrl: () => 'https://preview.example/',
    attachPreview: () => () => {},
    teardown() {},
    spawn: async () => ({
      output: new ReadableStream({ start(controller) { controller.close(); } }),
      input: new WritableStream({}),
      exit: Promise.resolve(0), kill() {}, resize() {},
    }),
  };
  const runtime = new VivariRuntime(vm, '/', { onDiagnostic: event => diagnostics.push(event) });
  runtime.diagnostic('error', 'process',
    'request failed {"password":"json-password-061"} Authorization: Basic YXBpLWtleS0wNjE=',
    { apiKey: 'object-api-key-061', nested: [{ refreshToken: 'nested-refresh-061' }] });
  const serialized = JSON.stringify(diagnostics);
  for (const secret of ['json-password-061', 'YXBpLWtleS0wNjE=', 'object-api-key-061', 'nested-refresh-061']) {
    assert.ok(!serialized.includes(secret), 'Vivari diagnostic callback must not expose ' + secret);
  }
});