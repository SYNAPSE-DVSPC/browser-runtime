import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRuntimeConfig, BrowserRuntime } from '../dist/index.js';

function source(files) {
  const values = new Map(Object.entries(files));
  return {
    list: () => [...values.keys()],
    readText: path => {
      if (!values.has(path)) throw Object.assign(new Error('not found: ' + path), { code: 'ENOENT' });
      return values.get(path);
    },
  };
}

test('loads SYNAPSE YAML config and resolves package script fallbacks', async () => {
  const input = source({
    '.synapse/project.yml': [
      'schema: synapse/v1',
      'project:',
      '  name: config-fixture',
      '  framework: vue',
      'runtime:',
      '  provider: browser',
      '  environment: node',
      '  version: "22"',
      'commands:',
      '  dev: npm run preview',
      '  build: npm run build:production',
      'preview:',
      '  mode: development',
      '  port: 4173',
      '  healthcheck:',
      '    path: /health',
      '    timeout: 45000',
      'production:',
      '  mode: build-and-start',
      '  output: dist',
      'deployment:',
      '  enabled: false',
      '  provider: render',
      '  target: web-service',
      '  build:',
      '    command: npm run build:production',
      '    output: dist',
      '  start:',
      '    command: npm run start',
      '  scaling:',
      '    minInstances: 1',
      '    maxInstances: 3',
      'environment:',
      '  required: [DATABASE_URL]',
      '  secrets:',
      '    DATABASE_URL: secret://project/database-url',
      'verification:',
      '  browserMount: true',
      '  routes: [/, /dashboard]',
    ].join('\n'),
    'package.json': JSON.stringify({ name: 'package-name', scripts: { build: 'vite build', start: 'node server.js', test: 'node test.js' } }),
  });
  const result = await resolveRuntimeConfig(input);
  assert.equal(result.schema, 'browser-runtime/resolved-v1');
  assert.deepEqual(result.project, { name: 'config-fixture', framework: 'vue', language: 'javascript' });
  assert.equal(result.runtime.provider, 'browser');
  assert.equal(result.commands.dev, 'npm run preview');
  assert.equal(result.commands.build, 'npm run build:production');
  assert.equal(result.commands.start, 'npm run start');
  assert.equal(result.commands.test, 'npm run test');
  assert.equal(result.provenance['commands.dev'], '.synapse/project.yml');
  assert.equal(result.provenance['commands.start'], 'package.json');
  assert.equal(result.preview.port, 4173);
  assert.equal(result.preview.healthcheck?.path, '/health');
  assert.equal(result.production?.output, 'dist');
  assert.equal(result.deployment?.provider, 'render');
  assert.equal(result.deployment?.build?.command, 'npm run build:production');
  assert.equal(result.deployment?.scaling?.maxInstances, 3);
  assert.deepEqual(result.environment.required, ['DATABASE_URL']);
  assert.deepEqual(result.environment.secrets, { DATABASE_URL: 'secret://project/database-url' });
  assert.deepEqual(result.verification.routes, ['/', '/dashboard']);
  assert.ok(result.sourceFiles.includes('.synapse/project.yml'));
});

test('native JSON config and explicit API configuration override project values', async () => {
  const input = source({
    'browser-runtime.config.json': JSON.stringify({ schema: 'browser-runtime/v1', commands: { dev: 'vite --host' }, preview: { port: 5173 } }),
    'package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
  });
  const result = await resolveRuntimeConfig(input, {
    config: { commands: { dev: 'vite --host 0.0.0.0', build: 'vite build' } },
    overrides: { preview: { port: 3000 } },
  });
  assert.equal(result.commands.dev, 'vite --host 0.0.0.0');
  assert.equal(result.commands.build, 'vite build');
  assert.equal(result.preview.port, 3000);
  assert.equal(result.provenance['commands.dev'], 'explicit-api-config');
});

test('package scripts are used when no external config exists', async () => {
  const result = await resolveRuntimeConfig(source({
    'package.json': JSON.stringify({ scripts: { dev: 'vite', build: 'vite build', start: 'node server.js' } }),
  }));
  assert.equal(result.commands.dev, 'npm run dev');
  assert.equal(result.commands.build, 'npm run build');
  assert.equal(result.runtime.provider, 'auto');
  assert.deepEqual(result.sourceFiles, ['package.json']);
  assert.deepEqual(result.production, { build: 'npm run build', start: 'npm run start' });
});

test('configuration validation rejects unsafe paths, commands, schemas and plaintext secrets', async () => {
  const files = source({ 'browser-runtime.config.json': JSON.stringify({ schema: 'unknown/v9' }) });
  await assert.rejects(resolveRuntimeConfig(files), /unsupported schema/);
  await assert.rejects(resolveRuntimeConfig(source({ 'browser-runtime.config.json': JSON.stringify({ commands: { dev: 'vite\nrm -rf /' } }) })), /single-line command/);
  await assert.rejects(resolveRuntimeConfig(source({ 'browser-runtime.config.json': JSON.stringify({ environment: { secrets: { API_KEY: 'plaintext-secret' } } }) })), /secret:\/\//);
  await assert.rejects(resolveRuntimeConfig(source({}), { configFile: '../outside.yml' }), /invalid project configuration path/);
  await assert.rejects(resolveRuntimeConfig(source({ 'browser-runtime.config.json': JSON.stringify({ production: { output: '../outside' } }) })), /invalid project configuration path/);
  await assert.rejects(resolveRuntimeConfig(source({ 'browser-runtime.config.json': JSON.stringify({ deployment: { build: { output: 'C:\\outside' } } }) })), /invalid project configuration path/);
  await assert.rejects(resolveRuntimeConfig(source({}), { configFile: 'missing.yml' }), /not found/);
});

test('BrowserRuntime exposes the same resolver against its project filesystem', async () => {
  const runtime = await BrowserRuntime.create();
  try {
    await runtime.writeFile('.synapse/project.yml', 'schema: synapse/v1\ncommands:\n  dev: npm run dev\n');
    const result = await runtime.resolveConfig();
    assert.equal(result.commands.dev, 'npm run dev');
    assert.equal(result.sourceFiles[0], '.synapse/project.yml');
  } finally {
    await runtime.dispose();
  }
});
