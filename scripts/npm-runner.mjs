import { spawnSync } from 'node:child_process';

export function npmCommand(args, {
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
} = {}) {
  if (platform !== 'win32') return { command: 'npm', args: [...args] };

  // npm exposes its actual JavaScript CLI and Node executable to lifecycle
  // scripts. Invoking that CLI via Node avoids trying to spawn npm.cmd directly,
  // which fails with EINVAL on Windows when shell mode is disabled.
  const npmCli = env.npm_execpath;
  if (npmCli && /\\.(?:c?js|mjs)$/i.test(npmCli)) {
    return {
      command: env.npm_node_execpath || execPath,
      args: [npmCli, ...args],
    };
  }

  // Direct "node scripts/build-site.mjs" invocation may not have npm's
  // lifecycle variables. Run the Windows command shim through cmd.exe instead.
  const commandShell = env.ComSpec || env.COMSPEC || 'cmd.exe';
  return {
    command: commandShell,
    args: ['/d', '/s', '/c', ['npm.cmd', ...args].join(' ')],
  };
}

export function runNpm(args, { cwd, env = process.env, stdio = 'inherit' } = {}) {
  const invocation = npmCommand(args, { env });
  const result = spawnSync(invocation.command, invocation.args, {
    cwd,
    stdio,
    env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(' ')} exited with ${result.status}`);
  }
}
