import type { ResolvedRuntimeConfig } from './runtime-config.js';

export type LifecycleOperation = 'install' | 'build' | 'test';
export type LifecycleServiceKind = 'development' | 'production';
export type LifecyclePhase = 'idle' | 'installing' | 'building' | 'testing' | 'starting' | 'process-started' | 'server-listening' | 'health-checking' | 'routes-verified' | 'ready' | 'stopping' | 'failed' | 'disposed';
export type LifecycleStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'timeout';
export type VerificationStatus = 'not-run' | 'pending' | 'passed' | 'failed';
export interface LifecycleVerification { processStarted: boolean; serverListening: boolean; healthCheck: VerificationStatus; routes: VerificationStatus; browserLoaded: VerificationStatus; applicationMounted: VerificationStatus; consoleErrors: VerificationStatus }

export interface LifecycleResult {
  processId: string; command: string; exitCode: number | null; status: LifecycleStatus;
  stdout: string; stderr: string; durationMs: number; errors: Array<{ code: string; message: string }>;
}
export interface LifecycleProcess {
  processId: string; command: string; status: LifecycleStatus;
  stdout: { subscribe(listener: (chunk: string) => void): () => void };
  stderr: { subscribe(listener: (chunk: string) => void): () => void };
  wait(): Promise<LifecycleResult>; kill(status?: 'cancelled' | 'timeout'): void;
}
export interface LifecycleResponse { status: number; headers: Record<string, string>; body: string }

/** Structural contract shared by BrowserRuntime, VivariRuntime and external execution adapters. */
export interface RuntimeLifecycleProvider {
  id?: string;
  capabilities?: readonly string[];
  exec(command: string, args?: string[], options?: { timeoutMs?: number }): LifecycleProcess;
  waitForPort(port: number, timeoutMs?: number): Promise<void>;
  request(port: number, path?: string, methodOrOptions?: string | { method?: string; timeoutMs?: number }, timeoutMs?: number): Promise<LifecycleResponse>;
  list?(dir?: string): Promise<string[]> | string[];
  url?(port: number, path?: string): string;
  previewUrl?(port: number, path?: string): string;
}
export interface LifecycleOptions {
  startupTimeoutMs?: number; requestTimeoutMs?: number; healthCheckIntervalMs?: number;
  serviceProcessTimeoutMs?: number; verifyRoutes?: boolean;
}
export interface LifecycleState {
  phase: LifecyclePhase; operation?: LifecycleOperation; service?: LifecycleServiceKind;
  processId?: string; port?: number; lastResult?: LifecycleResult; lastError?: string;
  providerId: string; providerCapabilities: string[]; missingCapabilities: string[]; verification: LifecycleVerification;
  warnings: string[]; updatedAt: number;
}
export interface LifecycleSession {
  kind: LifecycleServiceKind; process: LifecycleProcess; port?: number; url?: string;
  startedAt: number; stop(): Promise<LifecycleResult>;
}
export interface StartOptions {
  install?: boolean; build?: boolean; startupTimeoutMs?: number;
  requestTimeoutMs?: number; signal?: AbortSignal;
}
export class LifecycleError extends Error {
  constructor(message: string, readonly code: 'configuration' | 'command' | 'startup' | 'health-check' | 'disposed' | 'busy', options?: { cause?: unknown }) {
    super(message, options); this.name = 'LifecycleError';
  }
}

/** One executable plus argv only. Shell chaining, redirects, substitutions and expansions are rejected. */
export function parseLifecycleCommand(input: string): { command: string; args: string[] } {
  if (typeof input !== 'string' || !input.trim() || input.length > 2048 || /[\0\r\n]/.test(input))
    throw new LifecycleError('configured command must be a non-empty single-line command of at most 2048 characters', 'command');
  const tokens: string[] = [];
  let token = '', quote: "'" | '"' | undefined, escaped = false, started = false;
  for (const char of input) {
    if (escaped) { token += char; escaped = false; started = true; continue; }
    if (char === '\\' && quote !== "'") { escaped = true; started = true; continue; }
    if (quote) { if (char === quote) quote = undefined; else token += char; started = true; continue; }
    if (char === "'" || char === '"') { quote = char; started = true; continue; }
    if (/\s/.test(char)) { if (started) { tokens.push(token); token = ''; started = false; } continue; }
    if (';&|<>'.includes(char) || char.charCodeAt(0) === 96 || char === '$' || char === '(' || char === ')')
      throw new LifecycleError('shell syntax is not permitted in configured commands (found "' + char + '")', 'command');
    token += char; started = true;
  }
  if (escaped || quote) throw new LifecycleError('configured command contains an incomplete escape or unclosed quote', 'command');
  if (started) tokens.push(token);
  if (!tokens.length || !tokens[0]) throw new LifecycleError('configured command does not contain an executable', 'command');
  return { command: tokens[0]!, args: tokens.slice(1) };
}

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class RuntimeLifecycleController {
  private phase: LifecyclePhase = 'idle';
  private listeners = new Set<(state: LifecycleState) => void>();
  private warnings: string[] = [];
  private lastResult?: LifecycleResult;
  private lastError?: string;
  private activeTask?: LifecycleOperation;
  private activeProcess?: LifecycleProcess;
  private session?: LifecycleSession;
  private verification: LifecycleVerification = { processStarted: false, serverListening: false, healthCheck: 'not-run', routes: 'not-run', browserLoaded: 'not-run', applicationMounted: 'not-run', consoleErrors: 'not-run' };
  private disposed = false;
  private readonly startupTimeout: number;
  private readonly requestTimeout: number;
  private readonly interval: number;
  private readonly providerCapabilities: string[];
  private readonly missingCapabilities: string[];
  private readonly providerId: string;

  constructor(private readonly provider: RuntimeLifecycleProvider, readonly config: ResolvedRuntimeConfig, private readonly options: LifecycleOptions = {}) {
    for (const [name, value] of Object.entries({
      startupTimeoutMs: options.startupTimeoutMs, requestTimeoutMs: options.requestTimeoutMs,
      healthCheckIntervalMs: options.healthCheckIntervalMs, serviceProcessTimeoutMs: options.serviceProcessTimeoutMs,
    })) if (value !== undefined && (!Number.isFinite(value) || value <= 0)) throw new RangeError(name + ' must be a positive finite number');
    this.startupTimeout = options.startupTimeoutMs ?? config.preview.healthcheck?.timeout ?? 120_000;
    this.requestTimeout = options.requestTimeoutMs ?? 5_000;
    this.interval = options.healthCheckIntervalMs ?? 250;
    this.providerCapabilities = [...(provider.capabilities ?? [])];
    this.missingCapabilities = provider.capabilities === undefined ? [] : config.runtime.capabilities.filter(item => !this.providerCapabilities.includes(item));
    this.providerId = provider.id ?? 'runtime-provider';
    const selectedProvider = config.runtime.provider;
    if (provider.id && selectedProvider !== 'auto' && selectedProvider !== provider.id) this.warnings.push('project selected runtime provider ' + selectedProvider + ' but the supplied provider is ' + provider.id);
    if (provider.capabilities === undefined && config.runtime.capabilities.length) this.warnings.push('provider did not advertise capabilities; configured requirements could not be checked');
    for (const missing of this.missingCapabilities) this.warnings.push('configured runtime capability is not provided by this backend: ' + missing);
  }

  get state(): LifecycleState {
    return {
      phase: this.phase, ...(this.activeTask ? { operation: this.activeTask } : {}),
      ...(this.session ? { service: this.session.kind, processId: this.session.process.processId } : {}),
      ...(this.session?.port ? { port: this.session.port } : {}),
      ...(this.lastResult ? { lastResult: this.lastResult } : {}),
      ...(this.lastError ? { lastError: this.lastError } : {}),
      providerId: this.providerId, providerCapabilities: [...this.providerCapabilities], missingCapabilities: [...this.missingCapabilities], verification: { ...this.verification },
      warnings: [...this.warnings], updatedAt: Date.now(),
    };
  }
  subscribe(listener: (state: LifecycleState) => void): () => void {
    this.assertActive(); this.listeners.add(listener);
    try { listener(this.state); } catch { /* observer isolation */ }
    return () => this.listeners.delete(listener);
  }
  private emit(phase: LifecyclePhase, result?: LifecycleResult, error?: string) {
    this.phase = phase;
    if (result !== undefined) this.lastResult = result;
    if (error !== undefined || phase === 'idle' || phase === 'ready') this.lastError = error;
    const current = this.state;
    for (const listener of [...this.listeners]) { try { listener(current); } catch { /* observer isolation */ } }
  }
  private assertActive() { if (this.disposed) throw new LifecycleError('lifecycle controller has been disposed', 'disposed'); }
  private commandFor(op: LifecycleOperation | LifecycleServiceKind): string {
    if (op === 'install') { if (this.config.commands.install) return this.config.commands.install; if (this.config.sourceFiles.includes('package.json')) return (this.config.runtime.packageManager ?? 'npm') + ' install'; return ''; }
    if (op === 'test') return this.config.commands.test ?? '';
    if (op === 'build') return this.config.production?.build ?? this.config.deployment?.build?.command ?? this.config.commands.build ?? '';
    if (op === 'development') return this.config.commands.dev ?? '';
    return this.config.production?.start ?? this.config.deployment?.start?.command ?? this.config.commands.start ?? '';
  }
  private parse(op: LifecycleOperation | LifecycleServiceKind) {
    const command = this.commandFor(op);
    if (!command) throw new LifecycleError('no command is configured for lifecycle operation "' + op + '"', 'configuration');
    return parseLifecycleCommand(command);
  }

  async run(op: LifecycleOperation, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<LifecycleResult> {
    this.assertActive();
    if (this.activeTask || this.session) throw new LifecycleError('another configured task or service is already active', 'busy');
    if (options.signal?.aborted) throw new DOMException('operation aborted', 'AbortError');
    const parsed = this.parse(op);
    this.activeTask = op;
    this.emit(op === 'install' ? 'installing' : op === 'build' ? 'building' : 'testing');
    let process: LifecycleProcess;
    try { process = this.provider.exec(parsed.command, parsed.args, options.timeoutMs ? { timeoutMs: options.timeoutMs } : undefined); this.activeProcess = process; }
    catch (error) {
      this.activeTask = undefined;
      const message = error instanceof Error ? error.message : String(error);
      this.emit('failed', undefined, message);
      throw new LifecycleError('provider failed to launch ' + op + ': ' + message, 'startup', { cause: error });
    }
    const abort = () => process.kill();
    options.signal?.addEventListener('abort', abort, { once: true });
    try {
      if (options.signal?.aborted) abort();
      let result = await process.wait();
      if (result.status === 'completed' && op === 'build') result = await this.verifyBuildOutput(result);
      this.activeTask = undefined;
      if (!this.disposed) this.emit(result.status === 'completed' ? 'idle' : 'failed', result,
        result.status === 'completed' ? undefined : (result.stderr.trim() || result.errors.map(x => x.message).join('; ') || op + ' ended with status ' + result.status));
      return result;
    } finally {
      options.signal?.removeEventListener('abort', abort);
      this.activeTask = undefined;
      if (this.activeProcess === process) this.activeProcess = undefined;
    }
  }

  private async verifyBuildOutput(result: LifecycleResult): Promise<LifecycleResult> {
    const output = this.config.production?.output ?? this.config.deployment?.build?.output;
    if (!output) return result;
    if (!this.provider.list) {
      this.warnings.push('build output directory ' + output + ' was not verified because the provider does not expose workspace listing');
      return result;
    }
    try {
      const files = await this.provider.list(output);
      if (files.length) return result;
      throw new Error('directory is empty');
    } catch (error) {
      const message = 'configured build output "' + output + '" is missing or empty: ' + (error instanceof Error ? error.message : String(error));
      this.warnings.push(message);
      return {
        ...result,
        status: 'failed',
        exitCode: result.exitCode === 0 ? 1 : result.exitCode,
        stderr: result.stderr ? result.stderr + '\n' + message : message,
        errors: [...result.errors, { code: 'build-output-missing', message }],
      };
    }
  }

  install(options: { timeoutMs?: number; signal?: AbortSignal } = {}) { return this.run('install', options); }
  build(options: { timeoutMs?: number; signal?: AbortSignal } = {}) { return this.run('build', options); }
  test(options: { timeoutMs?: number; signal?: AbortSignal } = {}) { return this.run('test', options); }

  async start(kind: LifecycleServiceKind = 'development', options: StartOptions = {}): Promise<LifecycleSession> {
    this.assertActive();
    if (this.activeTask || this.session) throw new LifecycleError('another configured task or service is already active', 'busy');
    if (options.signal?.aborted) throw new DOMException('service startup aborted', 'AbortError');
    if (options.install) {
      const result = await this.install({ signal: options.signal });
      if (result.status !== 'completed') throw new LifecycleError('dependency installation failed (' + result.status + ')', 'startup');
    }
    if (kind === 'production' && options.build) {
      const result = await this.build({ signal: options.signal });
      if (result.status !== 'completed') throw new LifecycleError('production build failed (' + result.status + ')', 'startup');
    }
    const parsed = this.parse(kind);
    const port = this.config.preview.port;
    const startupTimeout = options.startupTimeoutMs ?? this.startupTimeout;
    const processTimeout = this.options.serviceProcessTimeoutMs ?? (this.provider.capabilities?.includes('process-spawn') ? undefined : 300_000);
    this.verification = { processStarted: false, serverListening: false, healthCheck: 'not-run', routes: 'not-run', browserLoaded: 'not-run', applicationMounted: 'not-run', consoleErrors: 'not-run' };
    this.emit('starting');
    let process: LifecycleProcess;
    try { process = this.provider.exec(parsed.command, parsed.args, processTimeout ? { timeoutMs: processTimeout } : undefined); this.verification.processStarted = true; }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.emit('failed', undefined, message);
      throw new LifecycleError('provider failed to launch ' + kind + ' service: ' + message, 'startup', { cause: error });
    }
    const session: LifecycleSession = {
      kind, process, ...(port ? { port } : {}),
      ...(port ? { url: this.provider.url?.(port, this.config.preview.route) ?? this.provider.previewUrl?.(port, this.config.preview.route) } : {}),
      startedAt: Date.now(), stop: async () => this.stop(),
    };
    this.session = session;
    this.emit('process-started');
    void process.wait().then(result => {
      if (this.session?.process !== process || this.disposed) return;
      this.session = undefined;
      if (!this.disposed) this.emit(result.status === 'completed' ? 'idle' : 'failed', result,
        result.status === 'completed' ? undefined : (result.stderr.trim() || 'service exited with status ' + result.status));
    });
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      if (!options.signal) return;
      onAbort = () => reject(new DOMException('service startup aborted', 'AbortError'));
      options.signal.addEventListener('abort', onAbort, { once: true });
      if (options.signal.aborted) onAbort();
    });
    try {
      if (options.signal?.aborted) throw new DOMException('service startup aborted', 'AbortError');
      if (port) {
        await Promise.race([
          this.provider.waitForPort(port, startupTimeout),
          process.wait().then(result => { throw new LifecycleError('service exited before port ' + port + ' was ready (' + result.status + ')', 'startup'); }),
          aborted,
        ]);
        if (process.status !== 'running') throw new LifecycleError('service exited during startup', 'startup');
        this.verification.serverListening = true;
        this.emit('server-listening');
        await this.verify(kind, port, options, process);
      } else {
        this.warnings.push('no preview.port is configured; HTTP readiness was not verified');
        if (process.status !== 'running') throw new LifecycleError('service exited during startup', 'startup');
      }
      if (options.signal?.aborted || this.session?.process !== process) throw new LifecycleError('service stopped during startup', 'startup');
      this.emit('ready');
      return session;
    } catch (error) {
      process.kill(); await process.wait();
      if (this.session?.process === process) this.session = undefined;
      const message = error instanceof Error ? error.message : String(error);
      if (!this.disposed) this.emit('failed', undefined, message);
      throw error instanceof LifecycleError || error instanceof DOMException ? error : new LifecycleError('failed to start ' + kind + ': ' + message, 'startup', { cause: error });
    } finally {
      if (onAbort) options.signal?.removeEventListener('abort', onAbort);
    }
  }

  private async verify(kind: LifecycleServiceKind, port: number, options: StartOptions, process: LifecycleProcess) {
    const health = kind === 'production' && this.config.deployment?.healthcheck ? this.config.deployment.healthcheck : this.config.preview.healthcheck;
    const path = health?.path ?? this.config.preview.route ?? '/';
    const requestTimeout = options.requestTimeoutMs ?? this.requestTimeout;
    const deadline = Date.now() + (health?.timeout ?? this.startupTimeout);
    this.verification.healthCheck = 'pending';
    this.emit('health-checking');
    let lastFailure = 'no response';
    const exited = process.wait().then(result => { throw new LifecycleError('service exited during health check (' + result.status + (result.exitCode === null ? '' : ', exit ' + result.exitCode) + ')', 'startup'); });
    while (Date.now() <= deadline) {
      if (options.signal?.aborted) throw new DOMException('service startup aborted', 'AbortError');
      if (process.status !== 'running') throw new LifecycleError('service exited during health check', 'startup');
      try {
        const response = await Promise.race([this.provider.request(port, path, 'GET', requestTimeout), exited]);
        if (response.status >= 200 && response.status < 400) {
          this.verification.healthCheck = 'passed';
          if (this.options.verifyRoutes ?? this.config.verification.startup) {
            this.verification.routes = 'pending';
            for (const route of this.config.verification.routes.filter(item => item !== path)) {
              const checked = await this.provider.request(port, route, 'GET', requestTimeout);
              if (checked.status < 200 || checked.status >= 400) throw new LifecycleError('verification route ' + route + ' returned HTTP ' + checked.status, 'health-check');
            }
            this.verification.routes = 'passed';
            this.emit('routes-verified');
          }
          if (this.config.verification.browserMount) this.warnings.push('browserMount requires a browser automation adapter; HTTP readiness does not prove browser mounting');
          if (this.config.verification.consoleErrors) this.warnings.push('consoleErrors requires a browser automation adapter; HTTP readiness does not inspect browser console output');
          return;
        }
        lastFailure = 'HTTP ' + response.status;
        this.verification.healthCheck = 'pending';
      } catch (error) {
        if (error instanceof LifecycleError) { if (this.verification.routes === 'pending') this.verification.routes = 'failed'; throw error; }
        if (process.status !== 'running') throw new LifecycleError('service exited during health check: ' + (error instanceof Error ? error.message : String(error)), 'startup', { cause: error });
        lastFailure = error instanceof Error ? error.message : String(error);
      }
      await Promise.race([pause(Math.min(this.interval, Math.max(0, deadline - Date.now()))), exited]);
    }
    this.verification.healthCheck = 'failed';
    throw new LifecycleError('health check failed for ' + path + ': ' + lastFailure, 'health-check');
  }

  async stop(): Promise<LifecycleResult> {
    this.assertActive();
    const session = this.session;
    if (!session) throw new LifecycleError('no configured service is running', 'configuration');
    this.emit('stopping');
    session.process.kill();
    const result = await session.process.wait();
    if (this.session?.process === session.process) this.session = undefined;
    this.emit('idle', result);
    return result;
  }
  async restart(kind: LifecycleServiceKind = 'development', options: StartOptions = {}) {
    this.assertActive(); if (this.session) await this.stop(); return this.start(kind, options);
  }
  async dispose() {
    if (this.disposed) return;
    const serviceProcess = this.session?.process;
    const taskProcess = this.activeProcess;
    try { if (serviceProcess) serviceProcess.kill(); if (taskProcess && taskProcess !== serviceProcess) taskProcess.kill(); } catch { /* best effort */ }
    await Promise.all([serviceProcess?.wait(), taskProcess && taskProcess !== serviceProcess ? taskProcess.wait() : undefined].filter(Boolean));
    this.session = undefined; this.activeProcess = undefined;
    this.disposed = true; this.activeTask = undefined;
    this.emit('disposed'); this.listeners.clear();
  }
}
export function createRuntimeLifecycle(provider: RuntimeLifecycleProvider, config: ResolvedRuntimeConfig, options: LifecycleOptions = {}) {
  return new RuntimeLifecycleController(provider, config, options);
}
