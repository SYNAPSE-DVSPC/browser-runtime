import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const temp = await mkdtemp(join(tmpdir(), 'browser-runtime-consumer-'));
// npm lifecycle scripts expose the exact npm CLI entry point. Invoking it through
// Node avoids Windows' inability to spawn npm.cmd directly without a shell.
const npmCli = process.env.npm_execpath;
const runNpm = (args, options = {}) => {
  if (npmCli) return run(process.execPath, [npmCli, ...args], options);
  return run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    ...options,
    ...(process.platform === 'win32' ? { shell: true } : {}),
  });
};
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: 'pipe', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
};

try {
  // npm publish --dry-run sets npm_config_dry_run=true for lifecycle scripts.
  // Explicitly disable that inherited setting here: this verifier must create
  // a real tarball so the clean consumer can install it.
  const packed = JSON.parse(runNpm([
    'pack', '--json', '--pack-destination', temp, '--dry-run=false',
  ], { cwd: root }));
  const file = packed[0];
  const files = new Set(file.files.map(item => item.path));
  for (const required of [
    'README.md', 'LICENSE', 'dist/index.js', 'dist/index.d.ts', 'dist/browser.js',
    'dist/vivari.js', 'types/browser-server.d.mts', 'types/agent-client.d.mts',
    'server/browser-server.mjs', 'server/agent-client.mjs', 'docs/public/SECURITY.md',
  ]) {
    if (!files.has(required)) throw new Error(`npm tarball is missing ${required}`);
  }
  for (const forbidden of ['docs/HANDOFF.md', 'docs/ENGINE_EVALUATION.md', 'docs/ARCHITECTURE.md']) {
    if (files.has(forbidden)) throw new Error(`internal document leaked into npm tarball: ${forbidden}`);
  }
  if ([...files].some(path => path === 'index.html' || path.startsWith('site/'))) {
    throw new Error('public website files leaked into the npm tarball; deploy site/ independently');
  }
  if ([...files].some(path => path.startsWith('node_modules/') || path.startsWith('tests/'))) {
    throw new Error('development-only files leaked into npm tarball');
  }
  if ([...files].some(path =>
    path.split('/').includes('__pycache__') ||
    path.endsWith('.pyc') ||
    path.endsWith('.pyo')
  )) {
    throw new Error('generated Python bytecode or cache files leaked into npm tarball');
  }
  if ([...files].some(path => path.startsWith('sdk/'))) {
    throw new Error('obsolete nested SDK snapshot leaked into npm tarball');
  }

  const tarball = join(temp, file.filename);
  try {
    await access(tarball);
  } catch {
    throw new Error(`npm pack reported ${file.filename} but did not create ${tarball}`);
  }
  const consumer = join(temp, 'consumer');
  await (await import('node:fs/promises')).mkdir(consumer);
  await writeFile(join(consumer, 'package.json'), JSON.stringify({ name: 'browser-runtime-consumer-check', private: true, type: 'module' }, null, 2));
  runNpm(['install', '--dry-run=false', '--ignore-scripts', '--no-audit', '--no-fund', tarball, 'playwright', 'ws'], { cwd: consumer });

  const smoke = `
    import { BrowserRuntime, VirtualFS, toolset } from '@gc_synapse/browser-runtime';
    import { startBrowserServer } from '@gc_synapse/browser-runtime/browser-server';
    import { connectAgent } from '@gc_synapse/browser-runtime/agent-client';
    import { VivariRuntime } from '@gc_synapse/browser-runtime/vivari';
    const fs = new VirtualFS(); fs.mkdir('/workspace'); fs.writeFile('/workspace/ok.txt', 'ok');
    if (fs.readText('/workspace/ok.txt') !== 'ok') throw new Error('VirtualFS smoke failed');
    if (typeof BrowserRuntime.create !== 'function' || typeof VivariRuntime !== 'function' ||
        typeof toolset !== 'function' || typeof startBrowserServer !== 'function' || typeof connectAgent !== 'function') {
      throw new Error('package export smoke failed');
    }
    const runtime = await BrowserRuntime.create({ workspaceId: 'consumer-check' });
    await runtime.dispose();
    console.log('consumer imports and core runtime smoke passed');
  `;
  run(process.execPath, ['--input-type=module', '-e', smoke], { cwd: consumer });

  const typeSource = `
    import { BrowserRuntime, VirtualFS, type DevRuntime } from '@gc_synapse/browser-runtime';
    import { startBrowserServer, type BrowserServerOptions } from '@gc_synapse/browser-runtime/browser-server';
    import { connectAgent, type AgentBrowserClient } from '@gc_synapse/browser-runtime/agent-client';
    const options: BrowserServerOptions = { production: true, origins: ['https://app.example'] };
    const create = BrowserRuntime.create;
    const fs = new VirtualFS();
    const runtime = null as unknown as DevRuntime;
    const agent = Promise.resolve(null as unknown as AgentBrowserClient);
    void [options, create, fs, runtime, agent, startBrowserServer, connectAgent];
  `;
  const sourcePath = join(consumer, 'consumer.mts');
  await writeFile(sourcePath, typeSource);
  const tsc = resolve(root, 'node_modules/typescript/bin/tsc');
  run(process.execPath, [tsc, '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--lib', 'ES2022,DOM', sourcePath], { cwd: consumer });

  console.log(`Verified ${file.filename} (${file.size} bytes, ${file.files.length} files): clean Node and TypeScript consumer checks passed.`);
} finally {
  await rm(temp, { recursive: true, force: true });
}
