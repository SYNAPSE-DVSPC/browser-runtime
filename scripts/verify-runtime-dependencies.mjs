import { access, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const temp = await mkdtemp(join(tmpdir(), 'browser-runtime-full-consumer-'));
const npmCli = process.env.npm_execpath;
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: 'pipe', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
};
const npm = (args, options = {}) => npmCli
  ? run(process.execPath, [npmCli, ...args], options)
  : run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { ...options, ...(process.platform === 'win32' ? { shell: true } : {}) });

try {
  const pack = JSON.parse(npm(['pack', '--json', '--pack-destination', temp, '--dry-run=false'], { cwd: root }));
  const tarball = join(temp, pack[0].filename);
  await access(tarball);
  const consumer = join(temp, 'consumer');
  await mkdir(consumer);
  await writeFile(join(consumer, 'package.json'), JSON.stringify({ name: 'browser-runtime-full-consumer-check', private: true, type: 'module' }, null, 2));
  npm(['install', '--include=optional', '--dry-run=false', '--ignore-scripts', '--no-audit', '--no-fund', tarball], { cwd: consumer });
  const checker = join(consumer, 'node_modules', '@gc_synapse', 'browser-runtime', 'bin', 'browser-runtime-check.mjs');
  const report = run(process.execPath, [checker, '--json'], { cwd: consumer });
  const parsed = JSON.parse(report);
  const missing = parsed.groups.filter(group => !group.ready);
  if (missing.length) throw new Error('Full optional install is missing runtime assets: ' + JSON.stringify(missing));
  const smoke = `
    import assert from 'node:assert/strict';
    import { BrowserRuntime, LanguageRuntime, VivariRuntime } from '@gc_synapse/browser-runtime';
    import { startBrowserServer } from '@gc_synapse/browser-runtime/browser-server';
    import { connectAgent } from '@gc_synapse/browser-runtime/agent-client';
    assert.equal(typeof BrowserRuntime.create, 'function');
    assert.equal(typeof VivariRuntime, 'function');
    assert.equal(typeof LanguageRuntime, 'function');
    assert.equal(typeof startBrowserServer, 'function');
    assert.equal(typeof connectAgent, 'function');
    const runtime = await BrowserRuntime.create({ workspaceId: 'full-consumer-check' });
    await runtime.dispose();
    console.log('full feature consumer imports passed');
  `;
  run(process.execPath, ['--input-type=module', '-e', smoke], { cwd: consumer });
  console.log(`Verified ${pack[0].filename}: default npm install supplied all optional feature assets and remote-browser imports.`);
} finally {
  await rm(temp, { recursive: true, force: true });
}
