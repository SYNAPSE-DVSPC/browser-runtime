import test from 'node:test';
import assert from 'node:assert/strict';
import { detectProject } from '../dist/project-intelligence.js';

function workspace(files, options = {}) {
  const reads = [];
  const tree = Object.keys(files);
  return {
    reads,
    source: {
      listTree: () => ({ files: tree, directories: [] }),
      readText: path => {
        reads.push(path);
        if (!(path in files)) throw new Error(`ENOENT ${path}`);
        const value = files[path];
        if (value instanceof Error) throw value;
        return value;
      },
      ...options,
    },
  };
}

function root(result, path = '.') {
  const found = result.roots.find(item => item.path === path);
  assert.ok(found, `expected project root ${path}; got ${result.roots.map(item => item.path).join(', ')}`);
  return found;
}

test('detects and qualifies an existing React + Vite workspace without executing it', async () => {
  const { source, reads } = workspace({
    'package.json': JSON.stringify({
      packageManager: 'pnpm@9.0.0',
      scripts: { dev: 'vite' },
      dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
      devDependencies: { vite: '^8.0.0' },
    }),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0',
    'vite.config.ts': 'throw new Error("must never be evaluated or read");',
    'index.html': '<div id="app"></div>',
    'src/main.jsx': 'import React from "react";',
    'src/App.jsx': 'export default function App() {}',
    'README.md': 'readme content must not be read',
  });
  const result = await detectProject(source);
  const project = root(result);
  const react = project.frameworks.find(item => item.id === 'react');
  assert.equal(result.mode, 'read-only-static-analysis');
  assert.equal(react.qualification, 'qualified');
  assert.equal(react.integration, 'existing-starter');
  assert.equal(react.executionStatus, 'not-verified');
  assert.ok(project.buildTools.some(item => item.id === 'vite'));
  assert.equal(project.packageManager.id, 'pnpm');
  assert.ok(!reads.includes('vite.config.ts'));
  assert.ok(!reads.includes('README.md'));
});

test('detects multiple independent projects inside a monorepo without mixing their signals', async () => {
  const { source } = workspace({
    'package.json': JSON.stringify({ private: true, workspaces: ['apps/*', 'packages/*'] }),
    'pnpm-workspace.yaml': 'packages:\n  - apps/*',
    'apps/store/package.json': JSON.stringify({ dependencies: { next: '^15.0.0', react: '^19.0.0' } }),
    'apps/store/next.config.ts': 'export default {};',
    'apps/store/app/page.tsx': 'export default function Page() {}',
    'apps/admin/package.json': JSON.stringify({ dependencies: { vue: '^3.5.0' } }),
    'apps/admin/index.html': '<div id="app"></div>',
    'backend/requirements.txt': 'fastapi>=0.1\nuvicorn>=0.1\n',
    'backend/main.py': 'app = None',
  });
  const result = await detectProject(source);
  const workspaceRoot = root(result);
  const store = root(result, 'apps/store');
  const admin = root(result, 'apps/admin');
  const backend = root(result, 'backend');
  assert.equal(workspaceRoot.workspace.isRoot, true);
  assert.deepEqual(workspaceRoot.workspace.members, ['apps/admin', 'apps/store', 'backend']);
  assert.ok(store.frameworks.some(item => item.id === 'next'));
  assert.ok(store.frameworks.some(item => item.id === 'react'));
  assert.ok(!store.frameworks.some(item => item.id === 'vue'));
  assert.ok(admin.frameworks.some(item => item.id === 'vue'));
  assert.ok(!admin.frameworks.some(item => item.id === 'next'));
  assert.ok(backend.frameworks.some(item => item.id === 'fastapi'));
  assert.ok(!backend.frameworks.some(item => item.id === 'react'));
});

test('recovers framework signals from malformed package JSON but does not over-qualify it', async () => {
  const { source } = workspace({
    'package.json': '{ "dependencies": { "react": "^19.0.0", "vite": "^8.0.0", } broken',
    'src/main.jsx': 'createRoot(...)',
  });
  const result = await detectProject(source);
  const project = root(result);
  const react = project.frameworks.find(item => item.id === 'react');
  assert.ok(react);
  assert.equal(react.qualification, 'recognized');
  assert.equal(react.starterAvailable, true);
  assert.equal(project.qualification, 'needs-review');
  assert.ok(project.warnings.some(item => /malformed/.test(item)));
});

test('accepts JSONC package manifests with comments and trailing commas', async () => {
  const { source } = workspace({
    'package.json': `{
      // npm metadata can contain comments in editor-generated files
      "dependencies": { "vue": "^3.5.0", },
    }`,
    'src/main.js': 'createApp(...)',
  });
  const project = root(await detectProject(source));
  assert.equal(project.manifests.find(item => item.kind === 'package.json').valid, true);
  assert.equal(project.frameworks.find(item => item.id === 'vue').qualification, 'qualified');
});

test('detects nested Django and FastAPI candidates from Python metadata without running Python', async () => {
  const { source, reads } = workspace({
    'backend/requirements.txt': 'Django>=5.0\nfastapi>=0.1\n',
    'backend/manage.py': '# Django entry point - must not execute',
    'backend/config/settings.py': 'SECRET_KEY = "do-not-read"',
    'backend/main.py': 'raise RuntimeError("must not execute")',
  });
  const project = root(await detectProject(source), 'backend');
  assert.ok(project.frameworks.some(item => item.id === 'django' && item.qualification === 'qualified'));
  assert.ok(project.frameworks.some(item => item.id === 'fastapi' && item.qualification === 'qualified'));
  assert.equal(project.packageManager.id, 'pip');
  assert.deepEqual(reads, ['backend/requirements.txt', 'backend/main.py']);
});

test('detects Python uv/Poetry signals and reports competing package-manager metadata', async () => {
  const { source } = workspace({
    'pyproject.toml': '[project]\ndependencies = ["fastapi>=0.100"]\n[tool.poetry]\nname = "demo"\n',
    'uv.lock': 'version = 1',
    'poetry.lock': 'metadata',
  });
  const project = root(await detectProject(source));
  assert.ok(project.frameworks.some(item => item.id === 'fastapi'));
  assert.equal(project.packageManagers[0].id, 'uv');
  assert.ok(project.packageManagers[0].conflicts.some(item => item.includes('poetry')));
});

test('detects frameworks from config markers when package metadata is missing', async () => {
  const { source, reads } = workspace({
    'next.config.mjs': 'throw new Error("not evaluated");',
    'app/page.tsx': 'export default function Page() {}',
  });
  const project = root(await detectProject(source));
  const next = project.frameworks.find(item => item.id === 'next');
  assert.equal(next.qualification, 'qualified');
  assert.equal(next.integration, 'detector-only');
  assert.deepEqual(reads, ['app/page.tsx']);
  assert.ok(!reads.includes('next.config.mjs'));
});

test('identifies lockfile-only workspaces without inventing a framework', async () => {
  const { source } = workspace({
    'pnpm-lock.yaml': 'lockfileVersion: 9.0',
  });
  const project = root(await detectProject(source));
  assert.equal(project.packageManager.id, 'pnpm');
  assert.equal(project.frameworks.length, 0);
  assert.equal(project.qualification, 'recognized');
});

test('surfaces conflicting JavaScript package-manager declarations', async () => {
  const { source } = workspace({
    'package.json': JSON.stringify({ packageManager: 'npm@11.0.0', dependencies: { react: '19' } }),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0',
  });
  const project = root(await detectProject(source));
  assert.equal(project.packageManager.id, 'npm');
  assert.ok(project.packageManager.conflicts.some(item => /pnpm/.test(item)));
  assert.ok(project.warnings.some(item => /conflict/i.test(item)));
});

test('ignores generated/dependency directories and rejects unsafe paths', async () => {
  const { source } = workspace({
    'package.json': JSON.stringify({ dependencies: { react: '19' } }),
    'node_modules/vue/package.json': JSON.stringify({ dependencies: { vue: '3' } }),
    '.venv/lib/requirements.txt': 'django>=5',
    '../escape/package.json': JSON.stringify({ dependencies: { next: '15' } }),
    '/absolute/package.json': JSON.stringify({ dependencies: { next: '15' } }),
    'C:/private/package.json': JSON.stringify({ dependencies: { next: '15' } }),
    'src/App.jsx': 'export default 1',
  });
  const result = await detectProject(source);
  const project = root(result);
  assert.ok(project.frameworks.some(item => item.id === 'react'));
  assert.ok(!result.roots.some(item => item.path.includes('node_modules') || item.path.includes('.venv') || item.path.includes('escape')));
  assert.ok(result.warnings.some(item => /unsafe|unsupported/i.test(item)));
});

test('does not read oversized or symlinked manifests', async () => {
  const { source, reads } = workspace({
    'package.json': JSON.stringify({ dependencies: { react: '19' } }),
    'nested/package.json': JSON.stringify({ dependencies: { vue: '3' } }),
  }, {
    stat: path => path === 'package.json'
      ? { kind: 'file', size: 500_000 }
      : { kind: 'file', size: 20, isSymbolicLink: true },
  });
  const result = await detectProject(source, { maxFileBytes: 1024 });
  assert.deepEqual(reads, []);
  assert.ok(result.warnings.some(item => /oversized/i.test(item)));
  assert.ok(result.warnings.some(item => /symbolic link/i.test(item)));
});

test('bounds file discovery and metadata reads', async () => {
  const files = { 'package.json': JSON.stringify({ dependencies: { react: '19' } }) };
  for (let i = 0; i < 30; i++) files[`src/file-${i}.js`] = 'export {};';
  const { source } = workspace(files);
  const result = await detectProject(source, { maxFiles: 10 });
  assert.equal(result.truncated, true);
  assert.equal(result.filesDiscovered, 31);
  assert.equal(result.filesInspected, 10);
  assert.equal(result.sourceFilesInspected, 9);
  assert.ok(result.warnings.some(item => /file scan stopped/i.test(item)));
});


test('detects frameworks from scattered source imports when manifests are absent', async () => {
  const { source, reads } = workspace({
    'src/App.jsx': 'import React from "react";\nthrow new Error("must be treated as text");',
    'backend/main.py': 'from fastapi import FastAPI\nraise RuntimeError("must never execute")',
    'backend/config/settings.py': 'SECRET_KEY = "must not be read"',
    'README.md': 'React and FastAPI are mentioned here but this is not evidence',
  });
  const result = await detectProject(source);
  const frontend = root(result, '.');
  const backend = root(result, 'backend');
  assert.equal(frontend.frameworks.find(item => item.id === 'react').qualification, 'qualified');
  assert.equal(backend.frameworks.find(item => item.id === 'fastapi').qualification, 'qualified');
  assert.equal(result.sourceFilesInspected, 2);
  assert.ok(reads.includes('src/App.jsx'));
  assert.ok(reads.includes('backend/main.py'));
  assert.ok(!reads.includes('backend/config/settings.py'));
  assert.ok(!reads.includes('README.md'));
  assert.ok(frontend.frameworks.find(item => item.id === 'react').evidence.some(item => item.kind === 'source-marker'));
});



test('separates manifest-free projects from conventional nested source directories', async () => {
  const { source } = workspace({
    'apps/client/src/components/App.tsx': 'import React from "react"; export default App;',
    'apps/server/src/index.ts': 'import express from "express"; export default express;',
    'apps/server/src/routes/users.ts': 'export const users = [];',
  });
  const result = await detectProject(source);
  const client = root(result, 'apps/client');
  const server = root(result, 'apps/server');
  assert.ok(client.frameworks.some(item => item.id === 'react'));
  assert.ok(server.frameworks.some(item => item.id === 'express'));
  assert.ok(!client.frameworks.some(item => item.id === 'express'));
  assert.ok(!server.frameworks.some(item => item.id === 'react'));
});

test('recognizes conventionally named requirements files even in messy Python projects', async () => {
  const { source } = workspace({
    'backend/requirements-prod.txt': 'fastapi>=0.100\n',
    'backend/main.py': 'from fastapi import FastAPI',
  });
  const project = root(await detectProject(source), 'backend');
  assert.ok(project.manifests.some(item => item.kind === 'requirements-prod.txt'));
  assert.equal(project.packageManager.id, 'pip');
  assert.equal(project.packageManager.source, 'requirements-prod.txt');
  assert.equal(project.frameworks.find(item => item.id === 'fastapi').qualification, 'qualified');
  assert.ok(project.languages.includes('python'));
});


test('does not guess npm from package.json and retains mixed Python manager evidence', async () => {
  const { source } = workspace({
    'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'pyproject.toml': '[tool.poetry]\nname = "demo"\n',
    'poetry.lock': 'metadata',
    'requirements-prod.txt': 'fastapi>=0.100\n',
  });
  const project = root(await detectProject(source));
  assert.ok(!project.packageManagers.some(item => item.id === 'npm'));
  assert.ok(project.packageManagers.some(item => item.id === 'poetry'));
  assert.ok(project.packageManagers.find(item => item.id === 'poetry').conflicts.some(item => /pip/.test(item)));
});

test('rejects invalid limits instead of silently disabling the safety budget', async () => {
  const { source } = workspace({ 'package.json': '{}' });
  await assert.rejects(() => detectProject(source, { maxFiles: 0 }), /maxFiles must be a positive integer/);
  await assert.rejects(() => detectProject(source, { maxTotalBytes: Number.POSITIVE_INFINITY }), /maxTotalBytes must be a positive integer/);
});
