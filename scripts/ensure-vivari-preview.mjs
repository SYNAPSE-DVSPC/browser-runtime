#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(process.cwd(), '.vivari');
const vendorWorker = path.join(root, 'node_modules', '@vivari', 'core', 'dist', 'assets', 'sw.js');
const canonicalWorker = path.join(root, 'sw.js');
const previewWorker = path.join(root, 'preview', 'sw.js');
const patcher = fileURLToPath(new URL('./patch-vivari-preview.mjs', import.meta.url));

if (!fs.existsSync(vendorWorker)) {
  throw new Error(
    'Vivari preview assets are missing. Run the one-time setup with Git Bash: sh scripts/setup-vivari.sh, then rerun the release checks.',
  );
}

fs.mkdirSync(path.dirname(canonicalWorker), { recursive: true });
fs.copyFileSync(vendorWorker, canonicalWorker);

const patched = spawnSync(process.execPath, [patcher, canonicalWorker], {
  cwd: process.cwd(),
  encoding: 'utf8',
});
if (patched.stdout) process.stdout.write(patched.stdout);
if (patched.stderr) process.stderr.write(patched.stderr);
if (patched.error) throw patched.error;
if (patched.status !== 0) {
  throw new Error(`Vivari diagnostics patch failed with exit code ${patched.status ?? 'unknown'}.`);
}

const worker = fs.readFileSync(canonicalWorker, 'utf8');
const required = [
  '/* BROWSER_RUNTIME_DIAGNOSTICS_V1 */',
  'data-browser-runtime-diagnostics-v1',
  'maxPendingDiagnostics = 100',
  'pendingDiagnostics.splice(0)',
  'parent.postMessage(payload, targetOrigin)',
];
for (const marker of required) {
  if (!worker.includes(marker)) {
    throw new Error(`Prepared Vivari worker is missing required diagnostics marker: ${marker}`);
  }
}
const bootstrapStart = worker.indexOf('data-browser-runtime-diagnostics-v1');
const bootstrapEnd = worker.indexOf('</script>', bootstrapStart);
if (bootstrapStart < 0 || bootstrapEnd <= bootstrapStart) {
  throw new Error('Prepared Vivari diagnostics script could not be isolated for its origin check.');
}
const diagnosticsBootstrap = worker.slice(bootstrapStart, bootstrapEnd);
if (/postMessage\([^;]*,\s*['"]\*['"]\s*\)/.test(diagnosticsBootstrap)) {
  throw new Error('Prepared Vivari diagnostics bootstrap unexpectedly contains wildcard postMessage.');
}

fs.mkdirSync(path.dirname(previewWorker), { recursive: true });
fs.copyFileSync(canonicalWorker, previewWorker);
if (fs.readFileSync(previewWorker, 'utf8') !== worker) {
  throw new Error('Vivari canonical and preview service workers are not identical after preparation.');
}

console.log('Vivari preview diagnostics refreshed from the pinned vendor worker and mirrored to both served paths.');
