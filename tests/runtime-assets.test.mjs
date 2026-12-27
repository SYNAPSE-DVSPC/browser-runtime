import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { inspectRuntimeAssets, RUNTIME_ASSET_GROUPS } from '../scripts/runtime-assets.mjs';

test('runtime asset audit reports every missing optional feature file/package', async () => {
  const root = await mkdtemp(join(tmpdir(), 'browser-runtime-assets-'));
  try {
    const report = inspectRuntimeAssets(root, () => false);
    assert.equal(report.groups.length, RUNTIME_ASSET_GROUPS.length);
    assert.ok(report.groups.every(group => group.ready === false));
    assert.ok(report.groups.every(group => group.missing.length === group.files.length + group.packages.length));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('runtime asset audit passes when all documented browser assets and package resolvers exist', async () => {
  const root = await mkdtemp(join(tmpdir(), 'browser-runtime-assets-'));
  try {
    for (const group of RUNTIME_ASSET_GROUPS) {
      for (const file of group.files ?? []) {
        const target = join(root, 'node_modules', file);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, '');
      }
    }
    const report = inspectRuntimeAssets(root, () => true);
    assert.ok(report.groups.every(group => group.ready), JSON.stringify(report.groups.filter(group => !group.ready)));
    assert.ok(report.groups.every(group => group.missing.length === 0));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
