import { test } from 'node:test';
import assert from 'node:assert/strict';
import { npmCommand } from '../scripts/npm-runner.mjs';

test('Windows npm lifecycle invokes npm CLI through Node, not npm.cmd', () => {
  const invocation = npmCommand(['ci', '--omit=optional'], {
    platform: 'win32',
    execPath: 'C:\\Program Files\\nodejs\\node.exe',
    env: {
      npm_execpath: 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js',
      npm_node_execpath: 'C:\\Program Files\\nodejs\\node.exe',
    },
  });
  assert.deepEqual(invocation, {
    command: 'C:\\Program Files\\nodejs\\node.exe',
    args: [
      'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js',
      'ci',
      '--omit=optional',
    ],
  });
});

test('Windows direct invocation falls back to cmd.exe rather than spawning npm.cmd', () => {
  const invocation = npmCommand(['ci', '--no-audit'], {
    platform: 'win32',
    env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    execPath: 'C:\\Program Files\\nodejs\\node.exe',
  });
  assert.deepEqual(invocation, {
    command: 'C:\\Windows\\System32\\cmd.exe',
    args: ['/d', '/s', '/c', 'npm.cmd ci --no-audit'],
  });
});

test('POSIX npm invocation remains direct', () => {
  assert.deepEqual(npmCommand(['ci', '--no-fund'], {
    platform: 'linux',
    env: {},
    execPath: '/usr/bin/node',
  }), {
    command: 'npm',
    args: ['ci', '--no-fund'],
  });
});
