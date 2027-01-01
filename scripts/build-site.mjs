import { copyFile, cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceSite = path.join(root, 'site');
const workspace = path.join(sourceSite, 'workspace');
const output = path.join(root, 'build', 'site');
const nodeModules = path.join(workspace, 'node_modules');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(args) {
  const result = spawnSync(npm, args, { cwd: workspace, stdio: 'inherit', env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${npm} ${args.join(' ')} exited with ${result.status}`);
}

// Install from the committed workspace lockfile; no lifecycle scripts are run.
run(['ci', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund']);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

// Copy the public marketing site, but deliberately omit workspace source and
// package metadata. Only the compiled public workspace is added below.
for (const entry of await readdir(sourceSite, { withFileTypes: true })) {
  if (entry.name === 'workspace' || entry.name === '_headers') continue;
  await cp(path.join(sourceSite, entry.name), path.join(output, entry.name), { recursive: true });
}
const publicDocs = path.join(root, 'docs', 'public');
try { await stat(publicDocs); await cp(publicDocs, path.join(output, 'docs', 'public'), { recursive: true }); } catch { /* public docs are optional for the marketing shell */ }

const publicWorkspace = path.join(output, 'workspace');
const assets = path.join(publicWorkspace, 'assets');
await mkdir(assets, { recursive: true });
await copyFile(path.join(workspace, 'index.html'), path.join(publicWorkspace, 'index.html'));

await build({
  entryPoints: [path.join(workspace, 'src', 'main.js')],
  outfile: path.join(assets, 'workspace.js'),
  bundle: true,
  minify: true,
  sourcemap: false,
  sourcesContent: false,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'eof',
  treeShaking: true,
});

const monacoSource = path.join(nodeModules, 'monaco-editor', 'min', 'vs');
const monacoTarget = path.join(assets, 'vs');
await cp(monacoSource, monacoTarget, {
  recursive: true,
  filter: source => !source.endsWith('.map') && !source.endsWith('.ts'),
});
await copyFile(path.join(nodeModules, '@xterm', 'xterm', 'css', 'xterm.css'), path.join(assets, 'xterm.css'));
await copyFile(path.join(workspace, 'assets', 'workspace.css'), path.join(assets, 'workspace.css'));
const licenseFiles = [
  ['Browser Runtime', path.join(nodeModules, '@gc_synapse', 'browser-runtime', 'LICENSE')],
  ['Monaco Editor', path.join(nodeModules, 'monaco-editor', 'LICENSE')],
  ['xterm.js', path.join(nodeModules, '@xterm', 'xterm', 'LICENSE')],
  ['xterm.js Fit Addon', path.join(nodeModules, '@xterm', 'addon-fit', 'LICENSE')],
];
const licenseText = await Promise.all(licenseFiles.map(async ([name, file]) =>
  '===== ' + name + ' =====\n\n' + (await readFile(file, 'utf8')).trim()
));
await writeFile(path.join(assets, 'third-party-licenses.txt'), licenseText.join('\n\n\n') + '\n');
await import('node:fs/promises').then(({ writeFile }) => writeFile(
  path.join(assets, 'monaco-worker-bootstrap.js'),
  `self.MonacoEnvironment = { baseUrl: new URL('/workspace/assets/vs/', self.location.origin).href };\nimportScripts(new URL('base/worker/workerMain.js', self.MonacoEnvironment.baseUrl).href);\n`,
));

console.log(`Public site built at ${path.relative(root, output)}. Workspace source and package metadata were excluded.`);
