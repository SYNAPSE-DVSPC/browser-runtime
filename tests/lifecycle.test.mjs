import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker, MessageChannel } from 'node:worker_threads';
import {
  RuntimeLifecycleController,
  RuntimeProcess,
  BrowserRuntime,
  WorkerJsEngine,
  LifecycleError,
  parseLifecycleCommand,
} from '../dist/index.js';

function config(overrides = {}) {
  return {
    schema: 'browser-runtime/resolved-v1',
    sourceFiles: ['.synapse/project.yml'],
    project: { name: 'fixture', framework: 'vite', language: 'javascript' },
    runtime: { provider: 'auto', environment: 'node', capabilities: [] },
    commands: {
      install: 'npm install',
      dev: 'npm run "dev:browser" -- --host 0.0.0.0',
      build: 'npm run build',
      start: 'node server.js',
      test: 'npm test',
    },
    preview: { mode: 'development', port: 4173, route: '/', healthcheck: { path: '/health', timeout: 5000 } },
    production: { mode: 'build-and-start', build: 'npm run build', start: 'npm run start', output: 'dist' },
    deployment: { enabled: false, provider: 'auto', healthcheck: { path: '/ready', timeout: 500 } },
    environment: { required: [], secrets: {} },
    verification: { build: true, startup: true, browserMount: true, consoleErrors: true, routes: ['/', '/dashboard'] },
    provenance: {},
    warnings: [],
    ...overrides,
  };
}

class FakeProvider {
  capabilities = ['process-spawn'];
  calls = [];
  requests = [];
  statuses = [];
  waitCalls = [];
  portError;
  next = 1;
  processes = [];
  outputFiles = ['index.html'];

  exec(command, args = [], options) {
    this.calls.push({ command, args, options });
    const process = new RuntimeProcess('fake-' + this.next++, [command, ...args].join(' '));
    process.onKill = () => process.settle('cancelled', null);
    const oneShot = args[0] === 'install' || args[0] === 'test' || (args[0] === 'run' && args[1] === 'build');
    if (oneShot) queueMicrotask(() => process.settle('completed', 0));
    this.processes.push(process);
    return process;
  }

  async waitForPort(port, timeoutMs) {
    this.waitCalls.push({ port, timeoutMs });
    if (this.portError) throw this.portError;
  }

  async request(port, path = '/', method = 'GET', timeoutMs) {
    this.requests.push({ port, path, method, timeoutMs });
    const status = this.statuses.length ? this.statuses.shift() : 200;
    return { status, headers: { 'content-type': 'text/plain' }, body: status === 200 ? 'ok' : 'not ready' };
  }

  list(_dir = '.') { return this.outputFiles; }
  url(port, path = '/') { return 'https://preview.example/' + port + path.replace(/^\//, ''); }
}

test('command parser preserves quoted args and rejects shell execution syntax', () => {
  assert.deepEqual(parseLifecycleCommand('npm run "dev:browser" -- --host 0.0.0.0'), {
    command: 'npm', args: ['run', 'dev:browser', '--', '--host', '0.0.0.0'],
  });
  assert.deepEqual(parseLifecycleCommand("node 'server entry.js'"), { command: 'node', args: ['server entry.js'] });
  for (const input of ['npm run build && rm -rf /', 'echo $(whoami)', 'npm run dev > output.log', 'npm run dev; exit 0']) {
    assert.throws(() => parseLifecycleCommand(input), LifecycleError);
  }
});

test('runs configured install, build and test commands and emits structured state', async () => {
  const provider = new FakeProvider();
  const lifecycle = new RuntimeLifecycleController(provider, config());
  const phases = [];
  lifecycle.subscribe(state => phases.push(state.phase));
  for (const operation of ['install', 'build', 'test']) {
    const result = await lifecycle.run(operation);
    assert.equal(result.status, 'completed');
    assert.equal(result.exitCode, 0);
  }
  assert.deepEqual(provider.calls.map(call => [call.command, ...call.args]), [
    ['npm', 'install'],
    ['npm', 'run', 'build'],
    ['npm', 'test'],
  ]);
  assert.ok(phases.includes('installing'));
  assert.ok(phases.includes('building'));
  assert.ok(phases.includes('testing'));
  assert.equal(lifecycle.state.phase, 'idle');
  await lifecycle.dispose();
});


test('build reports a failed verification result when the configured output directory is missing', async () => {
  const provider = new FakeProvider();
  provider.outputFiles = [];
  const lifecycle = new RuntimeLifecycleController(provider, config());
  const result = await lifecycle.build();
  assert.equal(result.status, 'failed');
  assert.equal(result.exitCode, 1);
  assert.ok(result.errors.some(error => error.code === 'build-output-missing'));
  assert.match(result.stderr, /configured build output "dist" is missing or empty/);
  await lifecycle.dispose();
});

test('starts development service only after port, health and configured route checks pass', async () => {
  const provider = new FakeProvider();
  provider.statuses = [503, 200, 200, 200];
  const lifecycle = new RuntimeLifecycleController(provider, config(), { healthCheckIntervalMs: 1 });
  const phases = [];
  lifecycle.subscribe(state => phases.push(state.phase));
  const session = await lifecycle.start('development');
  assert.equal(session.kind, 'development');
  assert.equal(session.port, 4173);
  assert.equal(session.url, 'https://preview.example/4173');
  assert.equal(lifecycle.state.phase, 'ready');
  assert.deepEqual(lifecycle.state.verification, { processStarted: true, serverListening: true, healthCheck: 'passed', routes: 'passed', browserLoaded: 'not-run', applicationMounted: 'not-run', consoleErrors: 'not-run' });
  for (const phase of ['starting', 'process-started', 'server-listening', 'health-checking', 'routes-verified', 'ready']) assert.ok(phases.includes(phase), 'missing lifecycle phase ' + phase);
  assert.deepEqual(provider.calls[0], {
    command: 'npm',
    args: ['run', 'dev:browser', '--', '--host', '0.0.0.0'],
    options: undefined,
  });
  assert.deepEqual(provider.waitCalls[0], { port: 4173, timeoutMs: 5000 });
  assert.deepEqual(provider.requests.map(item => item.path), ['/health', '/health', '/', '/dashboard']);
  assert.equal(lifecycle.state.warnings.length, 2);
  const stopped = await session.stop();
  assert.equal(stopped.status, 'cancelled');
  assert.equal(lifecycle.state.phase, 'idle');
  await lifecycle.dispose();
});

test('production start can explicitly build first and uses deployment health-check settings', async () => {
  const provider = new FakeProvider();
  const lifecycle = new RuntimeLifecycleController(provider, config());
  const session = await lifecycle.start('production', { build: true });
  assert.deepEqual(provider.calls.map(call => [call.command, ...call.args]), [
    ['npm', 'run', 'build'],
    ['npm', 'run', 'start'],
  ]);
  assert.equal(provider.requests[0].path, '/ready');
  await session.stop();
  await lifecycle.dispose();
});

test('failed configured route verification kills the service and leaves an actionable error', async () => {
  const provider = new FakeProvider();
  provider.statuses = [200, 200, 404];
  const lifecycle = new RuntimeLifecycleController(provider, config());
  await assert.rejects(lifecycle.start('development'), error => {
    assert.ok(error instanceof LifecycleError);
    assert.equal(error.code, 'health-check');
    assert.match(error.message, /\/dashboard returned HTTP 404/);
    return true;
  });
  assert.equal(provider.processes[0].status, 'cancelled');
  assert.equal(lifecycle.state.phase, 'failed');
  assert.equal(lifecycle.state.verification.healthCheck, 'passed');
  assert.equal(lifecycle.state.verification.routes, 'failed');
  await lifecycle.dispose();
});

test('service startup fails and cleans up when the provider never opens the configured port', async () => {
  const provider = new FakeProvider();
  provider.portError = new Error('port 4173 not ready');
  const lifecycle = new RuntimeLifecycleController(provider, config());
  await assert.rejects(lifecycle.start('development'), /port 4173 not ready/);
  assert.equal(provider.processes[0].status, 'cancelled');
  assert.equal(lifecycle.state.phase, 'failed');
  assert.equal(lifecycle.state.verification.processStarted, true);
  assert.equal(lifecycle.state.verification.serverListening, false);
  assert.equal(lifecycle.state.verification.healthCheck, 'not-run');
  await lifecycle.dispose();
});

test('one-shot operations honour AbortSignal and reject overlapping work', async () => {
  const provider = new FakeProvider();
  const lifecycle = new RuntimeLifecycleController(provider, config());
  const controller = new AbortController();
  // Replace the default one-shot completion for this call with a held process.
  provider.exec = (command, args = [], options) => {
    const process = new RuntimeProcess('held', [command, ...args].join(' '));
    process.onKill = () => process.settle('cancelled', null);
    provider.processes.push(process);
    return process;
  };
  const pending = lifecycle.install({ signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  const result = await pending;
  assert.equal(result.status, 'cancelled');
  assert.equal(lifecycle.state.phase, 'failed');
  await lifecycle.dispose();
});



test('AbortSignal cancels service startup while the provider is still waiting for its port', async () => {
  const provider = new FakeProvider();
  provider.waitForPort = () => new Promise(() => {});
  const lifecycle = new RuntimeLifecycleController(provider, config());
  const controller = new AbortController();
  const starting = lifecycle.start('development', { signal: controller.signal });
  await new Promise(resolve => setTimeout(resolve, 0));
  controller.abort();
  await assert.rejects(starting, error => error.name === 'AbortError');
  assert.equal(provider.processes[0].status, 'cancelled');
  assert.equal(lifecycle.state.phase, 'failed');
  await lifecycle.dispose();
});

test('exposes provider capabilities and reports declared capability gaps without silently granting them', () => {
  const provider = new FakeProvider();
  provider.capabilities = ['worker-js', 'virtual-filesystem'];
  const plan = config({ runtime: { provider: 'browser', environment: 'browser-worker', capabilities: ['virtual-filesystem', 'process-spawn'] } });
  const lifecycle = new RuntimeLifecycleController(provider, plan);
  assert.deepEqual(lifecycle.state.providerCapabilities, ['worker-js', 'virtual-filesystem']);
  assert.deepEqual(lifecycle.state.missingCapabilities, ['process-spawn']);
  assert.ok(lifecycle.state.warnings.some(message => message.includes('process-spawn')));
});


const nodeWorkerFactory = main => {
  const channel = new MessageChannel();
  const worker = new Worker(`const {parentPort:p}=require('node:worker_threads');globalThis.postMessage=m=>p.postMessage(m);p.once('message',m=>{const port=m.port;(${main})({post:m=>port.postMessage(m),on:f=>port.on('message',f)})})`, { eval: true });
  worker.postMessage({ port: channel.port2 }, [channel.port2]);
  return {
    post: message => channel.port1.postMessage(message),
    onMessage: listener => channel.port1.on('message', listener),
    onError: listener => worker.on('error', error => listener(error.stack)),
    terminate: () => { channel.port1.close(); void worker.terminate(); },
  };
};

test('BrowserRuntime worker provider executes configured server lifecycle end-to-end', async () => {
  const runtime = await BrowserRuntime.create({ engine: new WorkerJsEngine(nodeWorkerFactory), timeoutMs: 5000, maxExecutionTimeoutMs: 30000 });
  const plan = config({
    commands: { install: 'npm install', dev: 'node server.js', build: 'npm run build', start: 'node server.js', test: 'npm test' },
    preview: { mode: 'development', port: 4173, route: '/', healthcheck: { path: '/health', timeout: 5000 } },
    verification: { build: true, startup: true, browserMount: false, consoleErrors: false, routes: ['/'] },
  });
  const lifecycle = new RuntimeLifecycleController(runtime, plan, { serviceProcessTimeoutMs: 20000 });
  try {
    await runtime.writeFile('server.js', "const http=require('http');http.createServer((req,res)=>{res.setHeader('content-type','text/plain');res.end(req.url==='/health'?'healthy':'hello')}).listen(4173)");
    const session = await lifecycle.start('development');
    assert.equal(lifecycle.state.phase, 'ready');
    assert.equal(session.port, 4173);
    const response = await runtime.request(4173, '/health');
    assert.equal(response.status, 200);
    assert.equal(response.body, 'healthy');
    const stopped = await lifecycle.stop();
    assert.equal(stopped.status, 'cancelled');
    assert.equal(lifecycle.state.phase, 'idle');
  } finally {
    await lifecycle.dispose();
    await runtime.dispose();
  }
});


test('dispose cancels an in-flight one-shot task instead of leaving an orphan process', async () => {
  const provider = new FakeProvider();
  provider.exec = (command, args = []) => {
    const process = new RuntimeProcess('dispose-held', [command, ...args].join(' '));
    process.onKill = () => process.settle('cancelled', null);
    provider.processes.push(process);
    return process;
  };
  const lifecycle = new RuntimeLifecycleController(provider, config());
  const pending = lifecycle.install();
  await Promise.resolve();
  await lifecycle.dispose();
  assert.equal((await pending).status, 'cancelled');
  assert.equal(provider.processes[0].status, 'cancelled');
  assert.equal(lifecycle.state.phase, 'disposed');
});


test('restart replaces a running service and recovers after an unexpected process exit', async () => {
  const provider = new FakeProvider();
  const lifecycle = new RuntimeLifecycleController(provider, config());
  const first = await lifecycle.start('development');
  const second = await lifecycle.restart('development');
  assert.equal(provider.processes[0].status, 'cancelled');
  assert.equal(second.process.processId, 'fake-2');
  assert.equal(lifecycle.state.phase, 'ready');
  provider.processes[1].settle('failed', 1);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(lifecycle.state.phase, 'failed');
  assert.equal(lifecycle.state.service, undefined);
  const third = await lifecycle.restart('development');
  assert.equal(third.process.processId, 'fake-3');
  assert.equal(lifecycle.state.phase, 'ready');
  await lifecycle.stop();
  await lifecycle.dispose();
});

test('controller does not own or dispose the underlying provider', async () => {
  const provider = new FakeProvider();
  const lifecycle = new RuntimeLifecycleController(provider, config());
  await lifecycle.dispose();
  assert.throws(() => lifecycle.subscribe(() => {}), /disposed/);
  assert.equal(provider.processes.length, 0);
});
