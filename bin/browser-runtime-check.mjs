#!/usr/bin/env node
import { inspectRuntimeAssets } from '../scripts/runtime-assets.mjs';

const report = inspectRuntimeAssets(process.cwd());
const missing = report.groups.filter(group => !group.ready);
if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  console.log('Browser Runtime · optional feature asset check');
  console.log('Project:', report.projectRoot);
  console.log('Browser asset base:', report.assetBase);
  for (const group of report.groups) {
    console.log(`${group.ready ? 'PASS' : 'MISSING'} — ${group.name}`);
    for (const item of group.missing) console.log('  missing: ' + item);
  }
  console.log('');
  if (missing.length) {
    console.error('Some optional feature assets are not installed or are not exposed at the default browser asset path.');
    console.error('Restore the default feature set with: npm install --include=optional @gc_synapse/browser-runtime');
    console.error('If packages exist under another static path, configure LanguageRuntime/PythonServer modules to that URL.');
  } else {
    console.log('All optional feature packages and required browser assets are present.');
  }
  console.log('Note: Playwright Chromium is a separate browser download: npx playwright install chromium');
  console.log('Note: @vivari/core is a separately installed host provider; it is not bundled as a second VM kernel.');
}
if (missing.length) process.exitCode = 1;
