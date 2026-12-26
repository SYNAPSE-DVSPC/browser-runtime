#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const win = process.platform === 'win32';
const port = (name, fallback) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`${name} must be a valid TCP port`);
  return value;
};
const SITE_PORT = port('PORT', 4173);
const SITE_PREVIEW_PORT = port('PREVIEW_PORT', SITE_PORT + 1);
const IDE_PORT = port('IDE_PORT', 8080);
const IDE_PREVIEW_PORT = port('IDE_PREVIEW_PORT', IDE_PORT + 1);
const BROWSER_PORT = port('BROWSER_PORT', 8090);
const HOST = process.env.HOST || '127.0.0.1';
const IDE_HOST = process.env.IDE_HOST || '127.0.0.1';
const BROWSER_HOST = process.env.BROWSER_HOST || '127.0.0.1';
const BROWSER_TOKEN = process.env.BROWSER_TOKEN || randomBytes(32).toString('hex');
const BROWSER_ORIGINS = `http://localhost:${IDE_PORT},http://127.0.0.1:${IDE_PORT}`;
const listenerPorts = [
  ['Site', SITE_PORT, HOST],
  ['Playground preview', SITE_PREVIEW_PORT, HOST],
  ['IDE', IDE_PORT, IDE_HOST],
  ['IDE preview', IDE_PREVIEW_PORT, IDE_HOST],
  ['Remote Browser', BROWSER_PORT, BROWSER_HOST],
];
if (new Set(listenerPorts.map(([, value]) => value)).size !== listenerPorts.length) {
  throw new Error('PORT, PREVIEW_PORT, IDE_PORT, IDE_PREVIEW_PORT and BROWSER_PORT must all be different ports.');
}
const children = [];
let stopping = false;

function npmBuild() {
  const npmCli = process.env.npm_execpath;
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, 'run', 'build'], { cwd: ROOT, stdio: 'inherit', env: process.env })
    : spawnSync(win ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit', env: process.env, shell: win });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Build failed with exit code ${result.status ?? 'unknown'}. Run npm ci and retry.`);
}

function pythonCommand() {
  if (process.env.PYTHON) return { command: process.env.PYTHON, prefix: [] };
  if (win) {
    const py = spawnSync('py', ['-3', '--version'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
    if (!py.error && py.status === 0) return { command: 'py', prefix: ['-3'] };
    return { command: 'python', prefix: [] };
  }
  return { command: 'python3', prefix: [] };
}

async function assertPortAvailable(label, targetPort, bindHost) {
  await new Promise((resolvePort, rejectPort) => {
    const probe = net.createServer();
    probe.once('error', error => {
      if (error.code === 'EADDRINUSE') {
        rejectPort(new Error(`${label} port ${targetPort} is already in use. Stop the older Browser Runtime/server process before running npm start, or choose another port with its environment variable.`));
      } else rejectPort(error);
    });
    probe.listen({ host: bindHost, port: targetPort, exclusive: true }, () => {
      probe.close(error => error ? rejectPort(error) : resolvePort());
    });
  });
}

function launch(label, command, args, env) {
  const child = spawn(command, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    windowsHide: true,
    shell: win && /\.cmd$/i.test(command),
  });
  child.__label = label;
  children.push(child);
  child.on('error', error => {
    if (!stopping) console.error(`[${label}] failed to launch: ${error.message}`);
  });
  child.on('exit', (code, signal) => {
    if (!stopping) {
      const state = signal ? `signal ${signal}` : `exit ${code}`;
      console.error(`[${label}] stopped unexpectedly (${state}).`);
    }
  });
  return child;
}

function assertChildRunning(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    throw new Error(`${child.__label} exited before its readiness checks completed (exit ${child.exitCode ?? child.signalCode ?? 'unknown'}).`);
  }
}

function wait(ms) { return new Promise(resolveWait => setTimeout(resolveWait, ms)); }

async function waitForPort(host, targetPort, child, timeoutMs = 7000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'connection refused';
  while (Date.now() < deadline) {
    assertChildRunning(child);
    const connected = await new Promise(resolveConnection => {
      const socket = net.createConnection({ host, port: targetPort });
      socket.once('connect', () => { socket.destroy(); resolveConnection(true); });
      socket.once('error', error => { lastError = error.message; socket.destroy(); resolveConnection(false); });
    });
    if (connected) return true;
    await wait(180);
  }
  throw new Error(`${child.__label} did not open ${host}:${targetPort}: ${lastError}`);
}

async function waitForHttp(label, url, child, validate, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    assertChildRunning(child);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(1200) });
      const detail = await validate(response);
      if (detail === true) return response;
      lastError = typeof detail === 'string' ? detail : `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await wait(180);
  }
  throw new Error(`${label} did not become healthy at ${url}: ${lastError}`);
}

async function waitForJson(label, url, child, validate) {
  return waitForHttp(label, url, child, async response => {
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      const body = (await response.text()).slice(0, 100).replace(/\s+/g, ' ');
      return `expected JSON, received ${contentType || 'an unknown content type'} (HTTP ${response.status}): ${body}`;
    }
    if (!response.ok) return `HTTP ${response.status}`;
    const value = await response.json();
    return validate(value) || true;
  });
}

function connectionHost(host) {
  if (host === '0.0.0.0' || host === '::' || host === '') return '127.0.0.1';
  return host;
}

function stopAll(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of [...children].reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      if (win) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
      else child.kill('SIGTERM');
    }
  }
  process.exitCode = exitCode;
  setTimeout(() => process.exit(exitCode), 250);
}

process.on('SIGINT', () => stopAll(130));
process.on('SIGTERM', () => stopAll(143));

try {
  console.log('\nBrowser Runtime · local product stack');
  console.log('Checking local ports before build/start…');
  for (const [label, targetPort, bindHost] of listenerPorts) await assertPortAvailable(label, targetPort, bindHost);

  console.log('1/2  Building the SDK and browser bundle…');
  if (!existsSync(resolve(ROOT, 'node_modules'))) throw new Error('Dependencies are not installed. Run npm ci once, then npm start.');
  npmBuild();

  console.log('\n2/2  Starting Playground, IDE and Browser…');
  const py = pythonCommand();
  const site = launch('Site + Playground', py.command, [...py.prefix, 'scripts/serve-site.py'], {
    HOST, PORT: String(SITE_PORT), PREVIEW_PORT: String(SITE_PREVIEW_PORT), IDE_PORT: String(IDE_PORT), BROWSER_PORT: String(BROWSER_PORT),
  });
  const ide = launch('IDE', py.command, [...py.prefix, 'ide/serve.py'], {
    IDE_HOST, IDE_PORT: String(IDE_PORT), IDE_PREVIEW_PORT: String(IDE_PREVIEW_PORT), PORT: String(SITE_PORT),
    BROWSER_PORT: String(BROWSER_PORT), BROWSER_TOKEN,
  });
  const browser = launch('Remote Browser', process.execPath, ['server/browser-server.mjs'], {
    BROWSER_PORT: String(BROWSER_PORT), BROWSER_HOST, BROWSER_TOKEN, BROWSER_ORIGINS,
  });

  const siteOrigin = `http://${connectionHost(HOST)}:${SITE_PORT}`;
  const ideOrigin = `http://${connectionHost(IDE_HOST)}:${IDE_PORT}`;
  const previewSetupUrl = `http://${connectionHost(IDE_HOST)}:${IDE_PREVIEW_PORT}/__browser-runtime-setup.html?session=12345678-1234-1234-1234-123456789abc&parent=${encodeURIComponent(ideOrigin)}`;

  await Promise.all([
    waitForJson('Public site configuration', `${siteOrigin}/app-config`, site, value =>
      value.playgroundUrl?.includes(`:${SITE_PORT}/playground/`) && value.ideUrl?.includes(`:${IDE_PORT}/ide/`) ? true : 'surface URLs do not match the configured ports'),
    waitForJson('IDE Browser configuration', `${ideOrigin}/api/browser/config`, ide, value =>
      value.url === `ws://${connectionHost(IDE_HOST)}:${BROWSER_PORT}` && value.token === BROWSER_TOKEN ? true : 'Browser URL/token do not match this stack'),
    waitForHttp('Playground bundle', `${siteOrigin}/playground/main.js`, site, async response =>
      response.status === 200 && (response.headers.get('content-type') || '').includes('javascript') ? true : `HTTP ${response.status}; expected JavaScript`),
    waitForHttp('IDE browser page', `${ideOrigin}/ide/browser.html`, ide, async response =>
      response.status === 200 && (response.headers.get('content-type') || '').includes('text/html') ? true : `HTTP ${response.status}; expected HTML`),
    waitForHttp('IDE isolated preview setup document', previewSetupUrl, ide, async response => {
      const body = await response.text();
      return response.status === 200 && body.includes('navigator.serviceWorker.register') ? true : `HTTP ${response.status}; setup bridge document was not served`;
    }),
    waitForHttp('IDE isolated preview Service Worker', `http://${connectionHost(IDE_HOST)}:${IDE_PREVIEW_PORT}/browser-runtime-preview-sw.js`, ide, async response =>
      response.status === 200 && (response.headers.get('content-type') || '').includes('javascript') ? true : `HTTP ${response.status}; preview worker was not served`),
  ]);

  console.log(`\nPlayground  ${siteOrigin}/playground/`);
  console.log(`IDE         ${ideOrigin}/ide/`);
  console.log(`Browser     ${ideOrigin}/ide/browser.html`);
  console.log(`Preview     http://localhost:${SITE_PREVIEW_PORT}/ (playground) · http://localhost:${IDE_PREVIEW_PORT}/ (IDE)`);
  console.log('Surface routes and the first-party preview bridge: ready');

  // Remote Browser is optional: Chromium may not have been installed yet, but
  // its config endpoint is still validated above and the other surfaces stay up.
  try {
    await waitForPort('127.0.0.1', BROWSER_PORT, browser, 9000);
    console.log('Remote Browser service: ready');
  } catch (error) {
    console.warn(`\nRemote Browser service did not start: ${error.message}`);
    console.warn('Install Chromium once with: npm run setup:browser');
  }

  console.log('\nAll available surfaces are running. Use the in-app links to switch between them. Press Ctrl+C to stop the stack.\n');
  await new Promise(resolveWait => {
    for (const child of [site, ide]) {
      if (child.exitCode !== null || child.signalCode !== null) {
        if (!stopping) stopAll(child.exitCode || 1);
        resolveWait();
        return;
      }
      child.once('exit', () => {
        if (!stopping) stopAll(child.exitCode || 1);
        resolveWait();
      });
    }
  });
} catch (error) {
  console.error(`\n[startup] ${error instanceof Error ? error.message : String(error)}`);
  stopAll(1);
}
