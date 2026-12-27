import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const pkg = readJson('package.json');
const lock = readJson('package-lock.json');
const errors = [];
const expectedRepository = 'git+https://github.com/SYNAPSE-DVSPC/browser-runtime.git';

if (pkg.name !== '@gc_synapse/browser-runtime') errors.push('Package name must be @gc_synapse/browser-runtime.');
if (!/^0\.5\.\d+$/.test(pkg.version)) errors.push(`Expected a pre-1.0 0.5.x release candidate; found ${pkg.version}.`);
if (pkg.license !== 'MIT') errors.push('Package license must be MIT.');
if (pkg.engines?.node !== '>=22') errors.push('Node engine must be >=22 (Node 20 is end-of-life).');
if (pkg.author !== 'GC (@gc-ed-ship)') errors.push('Package author must identify GC via https://github.com/gc-ed-ship.');
if (pkg.repository?.type !== 'git' || pkg.repository?.url !== expectedRepository) errors.push('Canonical Git repository metadata is missing or incorrect.');
const expectedHomepage = 'https://browser-runtime.udoedimek3.workers.dev/';
if (pkg.homepage !== expectedHomepage) errors.push(`Package homepage must point to the public website (${expectedHomepage}).`);
if (pkg.bugs?.url !== 'https://github.com/SYNAPSE-DVSPC/browser-runtime/issues') errors.push('Canonical issue tracker URL is missing or incorrect.');
if (lock.name !== pkg.name || lock.version !== pkg.version) errors.push('package-lock.json top-level name/version does not match package.json.');
const lockedRoot = lock.packages?.[''];
if (!lockedRoot || lockedRoot.version !== pkg.version || lockedRoot.engines?.node !== pkg.engines.node) {
  errors.push('package-lock.json root package metadata is out of sync.');
}
if (lockedRoot?.author !== pkg.author) errors.push('package-lock.json author metadata is out of sync.');
const sameMap = (a, b) => JSON.stringify(Object.fromEntries(Object.entries(a ?? {}).sort())) === JSON.stringify(Object.fromEntries(Object.entries(b ?? {}).sort()));
for (const field of ['dependencies', 'optionalDependencies', 'devDependencies']) {
  if (!sameMap(lockedRoot?.[field], pkg[field])) errors.push(`package-lock.json ${field} do not match package.json.`);
}
for (const required of ['pyodide', 'sql.js', '@electric-sql/pglite', 'wasmoon', '@ruby/wasm-wasi', '@ruby/3.4-wasm-wasi', 'swipl-wasm', 'monaco-editor', '@xterm/xterm', '@xterm/addon-fit', 'playwright', 'ws']) {
  if (!pkg.optionalDependencies?.[required]) errors.push(`Runtime feature package is not declared as an optional dependency: ${required}.`);
}
if (pkg.bin?.['browser-runtime-check'] !== './bin/browser-runtime-check.mjs') errors.push('browser-runtime-check CLI entry is missing.');

const sameMap = (a, b) => JSON.stringify(Object.fromEntries(Object.entries(a ?? {}).sort())) === JSON.stringify(Object.fromEntries(Object.entries(b ?? {}).sort()));
for (const field of ['dependencies', 'optionalDependencies', 'devDependencies']) {
  if (!sameMap(lockedRoot?.[field], pkg[field])) errors.push(`package-lock.json ${field} do not match package.json.`);
}
for (const required of ['pyodide', 'sql.js', '@electric-sql/pglite', 'wasmoon', '@ruby/wasm-wasi', '@ruby/3.4-wasm-wasi', 'swipl-wasm', 'monaco-editor', '@xterm/xterm', '@xterm/addon-fit', 'playwright', 'ws']) {
  if (!pkg.optionalDependencies?.[required]) errors.push(`Runtime feature package is not declared as an optional dependency: ${required}.`);
}
if (pkg.bin?.['browser-runtime-check'] !== './bin/browser-runtime-check.mjs') errors.push('browser-runtime-check CLI entry is missing.');

for (const field of ['build', 'typecheck', 'test:all', 'verify:pack', 'check:release', 'check:runtime-assets', 'verify:runtime-dependencies']) {
  if (!pkg.scripts?.[field]) errors.push(`Required release script is missing: ${field}.`);
}
for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md', 'docs/GITHUB-SETUP.md', 'docs/public/RELEASING.md', '.github/workflows/ci.yml', '.github/workflows/release-validation.yml']) {
  if (!fs.existsSync(path.join(root, file))) errors.push(`Required release file is missing: ${file}.`);
}
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
if (!changelog.includes(`## ${pkg.version} —`)) errors.push(`CHANGELOG.md must contain a section for ${pkg.version}.`);
if (!fs.existsSync(path.join(root, `docs/RELEASE_NOTES-${pkg.version}.md`))) errors.push(`Detailed release notes for ${pkg.version} are missing.`);
const team = fs.readFileSync(path.join(root, 'site/team.html'), 'utf8');
if (!team.includes('gc-ed-ship') || !team.includes('SYNAPSE-DVSPC')) errors.push('Public team page must identify the project lead and repository organization.');
for (const file of ['README.md', 'CONTRIBUTING.md', 'docs/public/OVERVIEW.md', 'docs/public/CONTRIBUTING.md', 'docs/public/RELEASING.md']) {
  const content = fs.readFileSync(path.join(root, file), 'utf8');
  if (!content.includes('gc-ed-ship') || !content.includes('SYNAPSE-DVSPC')) {
    errors.push(`${file} must include the project lead and organization references.`);
  }
  if (/github\.com\/gc_synapse|\bGC\s*\(gc_synapse\)/i.test(content)) {
    errors.push(`${file} still attributes the project to the old GitHub identity gc_synapse.`);
  }
}
const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
if (!/node-version: \[22, 24, 26\]/.test(ci)) errors.push('CI must test the supported Node LTS matrix: 22, 24 and 26.');

if (errors.length) {
  console.error('Release metadata check failed:\n' + errors.map((e) => `- ${e}`).join('\n'));
  process.exit(1);
}
console.log(`Release metadata OK: ${pkg.name}@${pkg.version}`);
console.log(`Repository: https://github.com/SYNAPSE-DVSPC/browser-runtime`);
console.log(`Website: ${pkg.homepage}`);
console.log(`Lead: GC (https://github.com/gc-ed-ship) · Organization: SYNAPSE-DVSPC`);
console.log(`Node engine: ${pkg.engines.node}`);
