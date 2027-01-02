import { RuntimeProcess, DevRuntime, HttpResponse, RuntimeInspection } from './index.js';
import { VirtualFS } from './vfs.js';
import { redactDiagnosticText, redactDiagnosticValue } from './devtools.js';

/** The parts of a booted @vivari/core instance used here. The package is never imported. */
export interface VivariLike {
  fs: { writeFile(path: string, data: string | Uint8Array): Promise<void>; readFile(path: string, encoding: 'utf-8'): Promise<string>; readdir(path: string, options: { withFileTypes: true }): Promise<any[]>; stat?(path: string): Promise<{ isFile?: (() => boolean) | boolean; isDirectory?: (() => boolean) | boolean; mode?: number }>; mkdir(path: string, options: { recursive: true }): Promise<unknown>; rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> };
  spawn(command: string, args?: string[], options?: { cwd?: string; terminal?: { cols: number; rows: number } }): Promise<{ output: ReadableStream<string>; input: WritableStream<string>; exit: Promise<number>; kill(): void; resize(size: { cols: number; rows: number }): void }>;
  on(event: any, listener: any): () => void;
  previewUrl(port: number, pathAndQuery?: string): string;
  attachPreview(frame: HTMLIFrameElement): () => void;
  teardown(): void;
}
export interface VivariDiagnostic { level: 'debug' | 'log' | 'info' | 'warn' | 'error'; category: string; source: string; message: string; details?: Record<string, unknown> }
export interface VivariRuntimeOptions { maxOutputChars?: number; maxProcesses?: number; defaultTimeoutMs?: number; maxExecutionTimeoutMs?: number; onDiagnostic?: (event: VivariDiagnostic) => void }


const VIVARI_NPM_SCRIPTS = new Set(['build', 'dev', 'preview', 'start', 'test']);
const VIVARI_NODE_LAUNCHERS = new Set(['node', 'node.exe', 'tsx', 'ts-node', 'ts-node-esm', 'bun', 'deno']);
const VIVARI_ENTRYPOINT_EXTENSION = /\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/i;

function shellTokens(segment: string): string[] {
  return (segment.match(/"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|[^\s]+/g) ?? []).map(token => {
    if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
      return token.slice(1, -1).replace(/\\(["'\\])/g, '$1');
    }
    return token;
  });
}

/** Resolve the file named by a package script, accounting for simple directory changes. */
function resolveNpmEntrypoint(command: string, baseCwd: string) {
  let cwd = baseCwd;
  for (const segment of command.split(/&&|\|\||[;|]/g)) {
    const tokens = shellTokens(segment);
    if (!tokens.length) continue;
    const executable = tokens[0].split(/[\\/]/).at(-1)?.toLowerCase();
    if (executable === 'cd') {
      const target = tokens[1];
      if (!target || target === '~' || target.includes('
export class VivariRuntime implements DevRuntime {
  readonly capabilities = ['vm-shell', 'process-spawn', 'workspace-filesystem', 'npm-package-manager', 'port-preview', 'live-preview-attachment'] as const;
  private ports = new Set<number>();
  private portWaiters = new Set<() => void>();
  private subs = new Set<(port: number) => void>();
  private live = new Set<RuntimeProcess>();
  private shells = new Set<{ kill(): void; exit: Promise<number> }>();
  private pendingShells = 0;
  private npmVersion?: string;
  private npmPreparation?: Promise<string>;
  private nextId = 1;
  private disposed = false;
  private ready: Promise<unknown>;
  readonly cwd: string;
  private readonly offEvents: Array<() => void> = [];
  constructor(private vm: VivariLike, cwd = '/', private readonly options: VivariRuntimeOptions = {}) {
    for (const key of ['maxOutputChars', 'maxProcesses', 'defaultTimeoutMs', 'maxExecutionTimeoutMs'] as const) {
      const value = options[key];
      const countLimit = key === 'maxOutputChars' || key === 'maxProcesses';
      if (value !== undefined && (!Number.isFinite(value) || value <= 0 || (countLimit && !Number.isSafeInteger(value)))) throw new RangeError(`${key} must be a positive ${countLimit ? 'integer' : 'finite number'}`);
    }
    this.cwd = VirtualFS.resolve('/', cwd);
    this.ready = this.cwd === '/' ? Promise.resolve() : vm.fs.mkdir(this.cwd, { recursive: true });
    this.offEvents.push(vm.on('server-ready', (port: number) => { if (!this.disposed) { this.ports.add(port); this.diagnostic('info', 'server', 'Vivari server is accepting connections', { port }); for (const f of [...this.subs]) { try { f(port); } catch { /* isolate observers */ } } } }));
    this.offEvents.push(vm.on('port', (port: number, kind: string) => { if (kind === 'close') { this.ports.delete(port); this.diagnostic('info', 'server', 'Vivari server port closed', { port }); } }));
    this.diagnostic('info', 'runtime', 'Vivari VM adapter attached', { cwd: this.cwd });
  }
  private assertActive() { if (this.disposed) throw new Error('runtime disposed'); }
  private diagnostic(level: VivariDiagnostic['level'], category: string, message: string, details?: Record<string, unknown>) {
    try { this.options.onDiagnostic?.({ level, category, source: 'vivari.' + category, message: redactDiagnosticText(message).slice(0, 8000), ...(details ? { details: redactDiagnosticValue(details) as Record<string, unknown> } : {}) }); } catch { /* diagnostics are observational and cannot affect VM operation */ }
  }
  /**
   * Record the package.json command npm will run so preview failures can be
   * traced to the selected source or compiled entrypoint. Inspection is
   * observational: manifest/stat failures never prevent process startup.
   */
  private async diagnoseNpmScript(
    scriptName: string,
    context: { cwd?: string; execution?: 'process' | 'shell'; processId?: string; shellId?: string; cwdKnown?: boolean } = {},
  ) {
    const cwd = VirtualFS.resolve('/', context.cwd ?? this.cwd);
    const details: Record<string, unknown> = {
      packageManager: 'npm',
      scriptName,
      cwd: context.cwdKnown === false ? undefined : cwd,
      initialProjectCwd: this.cwd,
      packageJson: context.cwdKnown === false ? undefined : VirtualFS.resolve(cwd, 'package.json'),
      execution: context.execution ?? 'process',
      cwdKnown: context.cwdKnown !== false,
      ...(context.processId ? { processId: context.processId } : {}),
      ...(context.shellId ? { shellId: context.shellId } : {}),
    };
    if (context.cwdKnown === false) {
      this.diagnostic('warn', 'process', 'Vivari npm script observed, but its interactive shell directory could not be resolved', details);
      return;
    }
    if (cwd !== this.cwd && !cwd.startsWith(this.cwd === '/' ? '/' : this.cwd + '/')) {
      this.diagnostic('warn', 'process', 'Vivari npm script runs outside the configured project root; package entrypoint inspection was skipped', details);
      return;
    }
    try {
      const packageJsonPath = VirtualFS.resolve(cwd, 'package.json');
      const raw = await this.vm.fs.readFile(packageJsonPath, 'utf-8');
      const manifest = JSON.parse(raw) as { scripts?: Record<string, unknown> };
      const script = manifest?.scripts?.[scriptName];
      if (typeof script !== 'string' || !script.trim()) {
        this.diagnostic('warn', 'process', 'Vivari npm lifecycle script is missing from package.json', details);
        return;
      }
      const entrypoint = resolveNpmEntrypoint(script, cwd);
      let entrypointExists: boolean | null = null;
      if (entrypoint && this.vm.fs.stat) {
        try {
          const stat = await this.vm.fs.stat(entrypoint.absolutePath);
          const isFile = typeof stat.isFile === 'function' ? stat.isFile() : stat.isFile;
          entrypointExists = isFile === true;
        } catch { entrypointExists = false; }
      }
      this.diagnostic('info', 'process', 'Vivari npm lifecycle script resolved from package.json', {
        ...details,
        packageJson: packageJsonPath,
        scriptCommand: redactDiagnosticText(script).slice(0, 2000),
        ...(entrypoint ? {
          scriptEntrypoint: entrypoint.entrypoint,
          scriptEntrypointPath: entrypoint.absolutePath,
          scriptEntrypointCwd: entrypoint.cwd,
          scriptEntrypointExists: entrypointExists,
        } : { scriptEntrypoint: null }),
      });
    } catch {
      this.diagnostic('warn', 'process', 'Vivari could not inspect package.json before npm script startup', details);
    }
  }
  private observeShellCommandLine(
    line: string,
    shellId: string,
    state: { cwd: string; cwdKnown: boolean },
  ) {
    for (const segment of line.split(/&&|\|\||[;|]/g)) {
      const tokens = shellTokens(segment);
      if (!tokens.length) continue;
      const executable = tokens[0].split(/[\\/]/).at(-1)?.toLowerCase();
      if (executable === 'cd') {
        const target = tokens[1];
        if (!target || target === '~' || target.includes('
    const clean = chunk.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    for (const line of clean.split(/\r?\n/).filter(value => value.trim())) {
      const level = /\b(error|failed|exception|traceback|fatal|err!)\b/i.test(line) ? 'error' : /\b(warn|warning)\b/i.test(line) ? 'warn' : 'log';
      this.diagnostic(level, source, line, details);
    }
  }
  /** Lexically confines adapter file operations to cwd. The underlying VM must still enforce OS/symlink isolation. */
  private abs(path: string) {
    const candidate = VirtualFS.resolve(this.cwd, path);
    if (candidate !== this.cwd && !candidate.startsWith(this.cwd === '/' ? '/' : `${this.cwd}/`)) throw Object.assign(new Error(`path escapes project root: ${path}`), { code: 'EPERM' });
    return candidate;
  }
  private assertNotProtectedPath(absolute: string) {
    const relative = absolute === this.cwd ? '' : absolute.slice(this.cwd.length + (this.cwd === '/' ? 0 : 1));
    const protectedPart = relative.split('/').filter(Boolean).find(part => part === 'node_modules' || part === '.git' || part === '.vivari');
    if (protectedPart) throw Object.assign(new Error(`protected workspace path cannot be changed through file tools: ${absolute}`), { code: 'EPERM' });
  }
  private async assertNoProtectedDescendants(absolute: string) {
    const visit = async (dir: string) => {
      for (const entry of await this.vm.fs.readdir(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.vivari') {
          throw Object.assign(new Error(`directory contains protected data and cannot be deleted: ${dir}/${entry.name}`), { code: 'EPERM' });
        }
        if (entry.isDirectory()) await visit(`${dir.replace(/\/$/, '')}/${entry.name}`);
      }
    };
    await visit(absolute);
  }
  private async assertNoSymlink(absolute: string) {
    let current = '/';
    for (const part of absolute.split('/').filter(Boolean)) {
      let entries: any[];
      try { entries = await this.vm.fs.readdir(current, { withFileTypes: true }); }
      catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') break;
        throw error;
      }
      const entry = entries.find(item => item.name === part);
      if (!entry) break;
      if (entry.isSymbolicLink?.()) throw Object.assign(new Error(`symbolic links are not allowed in workspace paths: ${absolute}`), { code: 'EPERM' });
      current = current === '/' ? `/${part}` : `${current}/${part}`;
    }
  }
  /** Prefer the filesystem's stat result over Dirent hints when classifying paths.
   * Some VM adapters expose incomplete Dirent metadata; treating a directory as a file
   * makes the IDE try to read paths such as src/frameworks/lit and raises EISDIR.
   */
  private async entryKind(absolute: string, entry: any): Promise<'directory' | 'file' | 'other'> {
    if (entry?.isSymbolicLink?.()) throw new Error(`symbolic links are not exposed by the Vivari workspace adapter: ${absolute}`);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const directory = typeof info.isDirectory === 'function' ? info.isDirectory() : info.isDirectory === true;
      if (directory) return 'directory';
      const file = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      return file ? 'file' : 'other';
    }
    if (typeof entry?.isDirectory === 'function') return entry.isDirectory() ? 'directory' : 'file';
    if (typeof entry?.isDirectory === 'boolean') return entry.isDirectory ? 'directory' : 'file';
    // Unknown entry types are not safe to advertise as readable files.
    return 'other';
  }
  async writeFile(path: string, data: string | Uint8Array) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute);
    const parent = absolute.slice(0, absolute.lastIndexOf('/')) || '/';
    await this.assertNoSymlink(parent);
    await this.vm.fs.mkdir(parent, { recursive: true });
    await this.assertNoSymlink(absolute);
    return this.vm.fs.writeFile(absolute, data);
  }
  async deleteFile(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root as a file'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    return this.vm.fs.rm(absolute, { recursive: false, force: false });
  }
  async deleteDirectory(path: string, recursive = true) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    await this.vm.fs.readdir(absolute, { withFileTypes: true }); // validate directory; ENOTDIR for files
    if (recursive) await this.assertNoProtectedDescendants(absolute);
    return this.vm.fs.rm(absolute, { recursive, force: false });
  }
  async createDirectory(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    return this.vm.fs.mkdir(absolute, { recursive: true });
  }
  async readText(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const isFile = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      if (!isFile) throw Object.assign(new Error(`cannot open workspace directory or non-file as text: ${path}`), { code: 'EISDIR' });
    }
    return this.vm.fs.readFile(absolute, 'utf-8');
  }
  /** Required for dev-server live update in a preview iframe. Returns a detach function. */
  attachPreview(frame: HTMLIFrameElement) {
    this.assertActive();
    let origin = 'unknown'; try { origin = new URL(frame.src).origin; } catch { /* frame may not have navigated yet */ }
    this.diagnostic('info', 'preview', 'Attaching Vivari live preview', { origin });
    const detach = this.vm.attachPreview(frame);
    let attached = true;
    return () => { if (!attached) return; attached = false; try { detach(); this.diagnostic('info', 'preview', 'Vivari live preview detached'); } catch (error) { this.diagnostic('warn', 'preview', 'Vivari preview detach failed', { error: String(error) }); throw error; } };
  }
  /** Interactive shell with stdin, for terminal UIs. */
  async shell(cols: number, rows: number, write: (data: string) => void) {
    this.assertActive(); await this.ready;
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) throw Object.assign(new Error('process limit reached'), { code: 'resource-limit' });
    this.pendingShells++;
    let child: Awaited<ReturnType<VivariLike['spawn']>>;
    try {
      if (this.disposed) throw new Error('runtime disposed');
      child = await this.vm.spawn('sh', [], { cwd: this.cwd, terminal: { cols, rows } });
      if (this.disposed) { child.kill(); throw new Error('runtime disposed'); }
    } finally { this.pendingShells--; }
    const shellId = 'vs' + this.nextId++;
    const shell = { kill: () => child.kill(), exit: child.exit };
    this.shells.add(shell);
    this.diagnostic('info', 'shell', 'Vivari interactive shell started', { shellId, cwd: this.cwd });
    void child.exit.then(code => this.diagnostic(code === 0 ? 'info' : 'error', 'shell', 'Vivari interactive shell exited', { shellId, exitCode: code }))
      .finally(() => this.shells.delete(shell)).catch(error => this.diagnostic('error', 'shell', 'Vivari shell exit signal failed', { shellId, error: String(error) }));
    let outputChars = 0;
    void child.output.pipeTo(new WritableStream({ write: d => {
      outputChars += d.length;
      if (outputChars > (this.options.maxOutputChars ?? 1_000_000)) { child.kill(); throw new Error('runtime output limit exceeded'); }
      this.diagnosticOutput('shell', d, { shellId });
      try { write(d); } catch { /* terminal subscribers are observational */ }
    } })).catch(error => this.diagnostic('error', 'shell', 'Vivari shell output stream failed', { shellId, error: String(error) }));
    const input = child.input.getWriter();
    const shellState = { cwd: this.cwd, cwdKnown: true, line: '', previousWasCR: false, escape: false };
    const observeInput = (data: string) => {
      for (const character of data) {
        if (character === '\r' || character === '\n') {
          if (character === '\n' && shellState.previousWasCR) { shellState.previousWasCR = false; continue; }
          const line = shellState.line;
          shellState.line = '';
          shellState.previousWasCR = character === '\r';
          if (line.trim()) this.observeShellCommandLine(line, shellId, shellState);
          continue;
        }
        shellState.previousWasCR = false;
        if (character === '\x1b') { shellState.escape = true; continue; }
        if (shellState.escape) {
          if (/[A-Za-z~]/.test(character)) shellState.escape = false;
          continue;
        }
        if (character === '\x7f' || character === '\b') { shellState.line = shellState.line.slice(0, -1); continue; }
        if (character.charCodeAt(0) < 32) continue;
        if (shellState.line.length < 4096) shellState.line += character;
        else { shellState.line = ''; shellState.cwdKnown = false; }
      }
    };
    return {
      send: (d: string) => {
        if (this.disposed) return Promise.reject(new Error('runtime disposed'));
        observeInput(d);
        return input.write(d);
      },
      resize: (c: number, r: number) => { if (!this.disposed) child.resize({ cols: c, rows: r }); },
      exit: child.exit,
      kill: () => child.kill(),
    };
  }
  async list(dir = '.') {
    this.assertActive(); await this.ready;
    const root = this.abs(dir), out: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') await visit(child, rel);
        else if (kind === 'file') out.push(rel);
      }
    };
    await visit(root, ''); return out.sort();
  }
  async listTree() {
    this.assertActive(); await this.ready;
    const root = this.cwd, files: string[] = [], directories: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') { directories.push(rel); await visit(child, rel); }
        else if (kind === 'file') files.push(rel);
      }
    };
    await visit(root, ''); return { files: files.sort(), directories: directories.sort() };
  }
  url(port: number, path = '/') { this.assertActive(); return this.vm.previewUrl(port, path); }
  previewUrl(port: number, path = '/') { return this.url(port, path); }

  /** Initializes Vivari's lazily provisioned npm binary and caches its version for this VM session. */
  preparePackageManager(timeoutMs = 120_000, signal?: AbortSignal): Promise<string> {
    this.assertActive();
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    if (this.npmVersion) return Promise.resolve(this.npmVersion);
    if (this.npmPreparation) return this.npmPreparation;
    if (signal?.aborted) return Promise.reject(new DOMException('npm initialization aborted', 'AbortError'));
    const process = this.exec('npm', ['--version'], { timeoutMs });
    const cancel = () => process.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    this.npmPreparation = process.wait().then(result => {
      if (signal?.aborted && result.status === 'cancelled') throw new DOMException('npm initialization aborted', 'AbortError');
      const version = result.stdout.trim().split(/\s+/).at(-1) ?? '';
      if (result.status !== 'completed' || result.exitCode !== 0 || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) {
        const detail = result.stderr.trim() || result.stdout.trim() || result.errors.map(x => x.message).join('; ');
        throw new Error(`npm initialization failed (${result.status}, exit ${result.exitCode})${detail ? `: ${detail}` : ''}`);
      }
      this.npmVersion = version;
      return version;
    }).catch(error => {
      this.npmPreparation = undefined;
      throw error;
    }).finally(() => signal?.removeEventListener('abort', cancel));
    return this.npmPreparation;
  }

  exec(command: string, args: string[] = [], opts: { timeoutMs?: number } = {}): RuntimeProcess {
    this.assertActive();
    const p = new RuntimeProcess(`v${this.nextId++}`, [command, ...args].join(' '));
    const startedAt = Date.now();
    this.diagnostic('info', 'process', 'Vivari process requested', { processId: p.processId, command, argumentCount: args.length, cwd: this.cwd });
    const npmScript = command === 'npm' ? npmScriptName(args) : undefined;
    if (npmScript) void this.diagnoseNpmScript(npmScript, { cwd: this.cwd, execution: 'process', processId: p.processId });
    const requestedTimeout = opts.timeoutMs ?? this.options.defaultTimeoutMs;
    if (requestedTimeout !== undefined && (!Number.isFinite(requestedTimeout) || requestedTimeout <= 0)) throw new RangeError('timeoutMs must be a positive finite number');
    const timeoutMs = requestedTimeout === undefined ? undefined : Math.min(requestedTimeout, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) { p.fail('resource-limit', 'process limit reached'); return p; }
    this.live.add(p);
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => { p.errors.push({ code: 'timeout', message: `exceeded ${timeoutMs} ms` }); p.kill('timeout'); }, timeoutMs);
    void p.wait().then(() => { if (timer) clearTimeout(timer); this.live.delete(p); });
    void this.ready.then(async () => {
      if (p.status !== 'running' || this.disposed) return undefined;
      return this.vm.spawn(command, args, { cwd: this.cwd });
    }).then(async child => {
      if (!child) return;
      if (p.status !== 'running' || this.disposed) return child.kill();
      p.onKill = () => child.kill();
      let chars = 0;
      const drained = child.output.pipeTo(new WritableStream({ write: d => {
        if (p.status !== 'running') return;
        chars += d.length;
        if (chars > (this.options.maxOutputChars ?? 1_000_000)) { p.fail('resource-limit', 'output limit exceeded'); child.kill(); return; }
        this.diagnosticOutput('process', d, { processId: p.processId, command });
        try { p.stdout.push(d); } catch { /* stream observers are isolated */ }
      } })).catch(error => this.diagnostic('error', 'process', 'Vivari process output stream failed', { processId: p.processId, command, error: String(error) }));
      const code = await child.exit;
      await Promise.race([drained, new Promise(r => setTimeout(r, 500))]);
      p.settle(code === 0 ? 'completed' : 'failed', code);
      this.diagnostic(code === 0 ? 'info' : 'error', 'process', 'Vivari process exited', { processId: p.processId, command, cwd: this.cwd, exitCode: code, status: p.status, durationMs: Date.now() - startedAt });
    }).catch(e => { p.fail('runtime-error', String(e)); this.diagnostic('error', 'process', 'Vivari process could not start or complete', { processId: p.processId, command, error: String(e), durationMs: Date.now() - startedAt }); });
    return p;
  }
  onPort(f: (port: number) => void) { this.assertActive(); this.subs.add(f); return () => { this.subs.delete(f); }; }
  waitForPort(port: number, timeoutMs = 30_000): Promise<void> {
    this.assertActive();
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new RangeError('port must be an integer between 1 and 65535');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    timeoutMs = Math.min(timeoutMs, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.ports.has(port)) return Promise.resolve();
    return new Promise((ok, no) => {
      let off = () => {};
      const finish = (error?: Error) => { clearTimeout(t); off(); this.portWaiters.delete(cancel); error ? no(error) : ok(); };
      const cancel = () => finish(new Error('runtime disposed'));
      const t = setTimeout(() => finish(new Error(`port ${port} not ready`)), timeoutMs);
      this.portWaiters.add(cancel);
      off = this.onPort(n => { if (n === port) finish(); });
    });
  }
  /** Asks from inside the VM, so it works whether or not previews are on another origin. */
  async request(port: number, path = '/'): Promise<HttpResponse> {
    this.assertActive();
    if (!this.ports.has(port)) throw new Error('nothing listening on port ' + port);
    const safePath = path.startsWith('/') ? path : `/${path}`;
    const code = `fetch(${JSON.stringify(`http://localhost:${port}${safePath}`)}).then(async r => process.stdout.write(JSON.stringify({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() })))`;
    const r = await this.exec('node', ['-e', code], { timeoutMs: 10_000 }).wait();
    if (r.status !== 'completed') throw new Error('request failed: ' + r.stdout.slice(-200));
    return JSON.parse(r.stdout);
  }
  inspect(): RuntimeInspection { return { ports: [...this.ports], processes: [...this.live].map(p => ({ processId: p.processId, command: p.command, status: p.status })) }; }
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offEvents) { try { off(); } catch { /* best-effort detach */ } }
    this.subs.clear();
    for (const cancel of [...this.portWaiters]) cancel();
    for (const p of [...this.live]) p.kill();
    for (const shell of [...this.shells]) { try { shell.kill(); } catch { /* best-effort */ } }
    try { this.vm.teardown(); this.diagnostic('info', 'runtime', 'Vivari VM teardown requested'); } catch (error) { this.diagnostic('error', 'runtime', 'Vivari VM teardown failed', { error: String(error) }); /* disposal remains terminal */ }
    await Promise.all([...this.live].map(p => p.wait()));
    // VM teardown owns final shell-process termination; do not let a broken provider exit promise hang disposal.
    this.shells.clear(); this.ports.clear();
  }
}
) || target.includes(String.fromCharCode(96))) continue;
      try { cwd = VirtualFS.resolve(cwd, target); } catch { /* retain last known directory */ }
      continue;
    }
    const launcherIndex = tokens.findIndex(token => VIVARI_NODE_LAUNCHERS.has(token.split(/[\\/]/).at(-1)?.toLowerCase() ?? ''));
    if (launcherIndex < 0) continue;
    const args = tokens.slice(launcherIndex + 1);
    for (let index = 0; index < args.length; index++) {
      const argument = args[index];
      if (argument === '-e' || argument === '--eval' || argument === '-p' || argument === '--print') break;
      if (argument.startsWith('-')) {
        if (['-r', '--require', '--import', '--loader', '--conditions'].includes(argument)) index++;
        continue;
      }
      if (VIVARI_ENTRYPOINT_EXTENSION.test(argument)) {
        return { entrypoint: argument, absolutePath: VirtualFS.resolve(cwd, argument), cwd };
      }
    }
  }
  return undefined;
}

function npmScriptName(args: string[]): string | undefined {
  const first = args[0];
  const name = first === 'run' || first === 'run-script' ? args[1] : first;
  return name && VIVARI_NPM_SCRIPTS.has(name) ? name : undefined;
}

/** Full-VM backend. stderr arrives merged into stdout. Shell isolation is provided by the VM, not this path guard. */
export class VivariRuntime implements DevRuntime {
  readonly capabilities = ['vm-shell', 'process-spawn', 'workspace-filesystem', 'npm-package-manager', 'port-preview', 'live-preview-attachment'] as const;
  private ports = new Set<number>();
  private portWaiters = new Set<() => void>();
  private subs = new Set<(port: number) => void>();
  private live = new Set<RuntimeProcess>();
  private shells = new Set<{ kill(): void; exit: Promise<number> }>();
  private pendingShells = 0;
  private npmVersion?: string;
  private npmPreparation?: Promise<string>;
  private nextId = 1;
  private disposed = false;
  private ready: Promise<unknown>;
  readonly cwd: string;
  private readonly offEvents: Array<() => void> = [];
  constructor(private vm: VivariLike, cwd = '/', private readonly options: VivariRuntimeOptions = {}) {
    for (const key of ['maxOutputChars', 'maxProcesses', 'defaultTimeoutMs', 'maxExecutionTimeoutMs'] as const) {
      const value = options[key];
      const countLimit = key === 'maxOutputChars' || key === 'maxProcesses';
      if (value !== undefined && (!Number.isFinite(value) || value <= 0 || (countLimit && !Number.isSafeInteger(value)))) throw new RangeError(`${key} must be a positive ${countLimit ? 'integer' : 'finite number'}`);
    }
    this.cwd = VirtualFS.resolve('/', cwd);
    this.ready = this.cwd === '/' ? Promise.resolve() : vm.fs.mkdir(this.cwd, { recursive: true });
    this.offEvents.push(vm.on('server-ready', (port: number) => { if (!this.disposed) { this.ports.add(port); this.diagnostic('info', 'server', 'Vivari server is accepting connections', { port }); for (const f of [...this.subs]) { try { f(port); } catch { /* isolate observers */ } } } }));
    this.offEvents.push(vm.on('port', (port: number, kind: string) => { if (kind === 'close') { this.ports.delete(port); this.diagnostic('info', 'server', 'Vivari server port closed', { port }); } }));
    this.diagnostic('info', 'runtime', 'Vivari VM adapter attached', { cwd: this.cwd });
  }
  private assertActive() { if (this.disposed) throw new Error('runtime disposed'); }
  private diagnostic(level: VivariDiagnostic['level'], category: string, message: string, details?: Record<string, unknown>) {
    try { this.options.onDiagnostic?.({ level, category, source: 'vivari.' + category, message: redactDiagnosticText(message).slice(0, 8000), ...(details ? { details: redactDiagnosticValue(details) as Record<string, unknown> } : {}) }); } catch { /* diagnostics are observational and cannot affect VM operation */ }
  }
  private diagnosticOutput(source: string, chunk: string, details: Record<string, unknown> = {}) {
    const clean = chunk.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    for (const line of clean.split(/\r?\n/).filter(value => value.trim())) {
      const level = /\b(error|failed|exception|traceback|fatal|err!)\b/i.test(line) ? 'error' : /\b(warn|warning)\b/i.test(line) ? 'warn' : 'log';
      this.diagnostic(level, source, line, details);
    }
  }
  /** Lexically confines adapter file operations to cwd. The underlying VM must still enforce OS/symlink isolation. */
  private abs(path: string) {
    const candidate = VirtualFS.resolve(this.cwd, path);
    if (candidate !== this.cwd && !candidate.startsWith(this.cwd === '/' ? '/' : `${this.cwd}/`)) throw Object.assign(new Error(`path escapes project root: ${path}`), { code: 'EPERM' });
    return candidate;
  }
  private assertNotProtectedPath(absolute: string) {
    const relative = absolute === this.cwd ? '' : absolute.slice(this.cwd.length + (this.cwd === '/' ? 0 : 1));
    const protectedPart = relative.split('/').filter(Boolean).find(part => part === 'node_modules' || part === '.git' || part === '.vivari');
    if (protectedPart) throw Object.assign(new Error(`protected workspace path cannot be changed through file tools: ${absolute}`), { code: 'EPERM' });
  }
  private async assertNoProtectedDescendants(absolute: string) {
    const visit = async (dir: string) => {
      for (const entry of await this.vm.fs.readdir(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.vivari') {
          throw Object.assign(new Error(`directory contains protected data and cannot be deleted: ${dir}/${entry.name}`), { code: 'EPERM' });
        }
        if (entry.isDirectory()) await visit(`${dir.replace(/\/$/, '')}/${entry.name}`);
      }
    };
    await visit(absolute);
  }
  private async assertNoSymlink(absolute: string) {
    let current = '/';
    for (const part of absolute.split('/').filter(Boolean)) {
      let entries: any[];
      try { entries = await this.vm.fs.readdir(current, { withFileTypes: true }); }
      catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') break;
        throw error;
      }
      const entry = entries.find(item => item.name === part);
      if (!entry) break;
      if (entry.isSymbolicLink?.()) throw Object.assign(new Error(`symbolic links are not allowed in workspace paths: ${absolute}`), { code: 'EPERM' });
      current = current === '/' ? `/${part}` : `${current}/${part}`;
    }
  }
  /** Prefer the filesystem's stat result over Dirent hints when classifying paths.
   * Some VM adapters expose incomplete Dirent metadata; treating a directory as a file
   * makes the IDE try to read paths such as src/frameworks/lit and raises EISDIR.
   */
  private async entryKind(absolute: string, entry: any): Promise<'directory' | 'file' | 'other'> {
    if (entry?.isSymbolicLink?.()) throw new Error(`symbolic links are not exposed by the Vivari workspace adapter: ${absolute}`);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const directory = typeof info.isDirectory === 'function' ? info.isDirectory() : info.isDirectory === true;
      if (directory) return 'directory';
      const file = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      return file ? 'file' : 'other';
    }
    if (typeof entry?.isDirectory === 'function') return entry.isDirectory() ? 'directory' : 'file';
    if (typeof entry?.isDirectory === 'boolean') return entry.isDirectory ? 'directory' : 'file';
    // Unknown entry types are not safe to advertise as readable files.
    return 'other';
  }
  async writeFile(path: string, data: string | Uint8Array) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute);
    const parent = absolute.slice(0, absolute.lastIndexOf('/')) || '/';
    await this.assertNoSymlink(parent);
    await this.vm.fs.mkdir(parent, { recursive: true });
    await this.assertNoSymlink(absolute);
    return this.vm.fs.writeFile(absolute, data);
  }
  async deleteFile(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root as a file'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    return this.vm.fs.rm(absolute, { recursive: false, force: false });
  }
  async deleteDirectory(path: string, recursive = true) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    await this.vm.fs.readdir(absolute, { withFileTypes: true }); // validate directory; ENOTDIR for files
    if (recursive) await this.assertNoProtectedDescendants(absolute);
    return this.vm.fs.rm(absolute, { recursive, force: false });
  }
  async createDirectory(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    return this.vm.fs.mkdir(absolute, { recursive: true });
  }
  async readText(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const isFile = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      if (!isFile) throw Object.assign(new Error(`cannot open workspace directory or non-file as text: ${path}`), { code: 'EISDIR' });
    }
    return this.vm.fs.readFile(absolute, 'utf-8');
  }
  /** Required for dev-server live update in a preview iframe. Returns a detach function. */
  attachPreview(frame: HTMLIFrameElement) {
    this.assertActive();
    let origin = 'unknown'; try { origin = new URL(frame.src).origin; } catch { /* frame may not have navigated yet */ }
    this.diagnostic('info', 'preview', 'Attaching Vivari live preview', { origin });
    const detach = this.vm.attachPreview(frame);
    let attached = true;
    return () => { if (!attached) return; attached = false; try { detach(); this.diagnostic('info', 'preview', 'Vivari live preview detached'); } catch (error) { this.diagnostic('warn', 'preview', 'Vivari preview detach failed', { error: String(error) }); throw error; } };
  }
  /** Interactive shell with stdin, for terminal UIs. */
  async shell(cols: number, rows: number, write: (data: string) => void) {
    this.assertActive(); await this.ready;
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) throw Object.assign(new Error('process limit reached'), { code: 'resource-limit' });
    this.pendingShells++;
    let child: Awaited<ReturnType<VivariLike['spawn']>>;
    try {
      if (this.disposed) throw new Error('runtime disposed');
      child = await this.vm.spawn('sh', [], { cwd: this.cwd, terminal: { cols, rows } });
      if (this.disposed) { child.kill(); throw new Error('runtime disposed'); }
    } finally { this.pendingShells--; }
    const shellId = 'vs' + this.nextId++;
    const shell = { kill: () => child.kill(), exit: child.exit };
    this.shells.add(shell);
    this.diagnostic('info', 'shell', 'Vivari interactive shell started', { shellId, cwd: this.cwd });
    void child.exit.then(code => this.diagnostic(code === 0 ? 'info' : 'error', 'shell', 'Vivari interactive shell exited', { shellId, exitCode: code }))
      .finally(() => this.shells.delete(shell)).catch(error => this.diagnostic('error', 'shell', 'Vivari shell exit signal failed', { shellId, error: String(error) }));
    let outputChars = 0;
    void child.output.pipeTo(new WritableStream({ write: d => {
      outputChars += d.length;
      if (outputChars > (this.options.maxOutputChars ?? 1_000_000)) { child.kill(); throw new Error('runtime output limit exceeded'); }
      this.diagnosticOutput('shell', d, { shellId });
      try { write(d); } catch { /* terminal subscribers are observational */ }
    } })).catch(error => this.diagnostic('error', 'shell', 'Vivari shell output stream failed', { shellId, error: String(error) }));
    const input = child.input.getWriter();
    return {
      send: (d: string) => { if (this.disposed) return Promise.reject(new Error('runtime disposed')); return input.write(d); },
      resize: (c: number, r: number) => { if (!this.disposed) child.resize({ cols: c, rows: r }); },
      exit: child.exit,
      kill: () => child.kill(),
    };
  }
  async list(dir = '.') {
    this.assertActive(); await this.ready;
    const root = this.abs(dir), out: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') await visit(child, rel);
        else if (kind === 'file') out.push(rel);
      }
    };
    await visit(root, ''); return out.sort();
  }
  async listTree() {
    this.assertActive(); await this.ready;
    const root = this.cwd, files: string[] = [], directories: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') { directories.push(rel); await visit(child, rel); }
        else if (kind === 'file') files.push(rel);
      }
    };
    await visit(root, ''); return { files: files.sort(), directories: directories.sort() };
  }
  url(port: number, path = '/') { this.assertActive(); return this.vm.previewUrl(port, path); }
  previewUrl(port: number, path = '/') { return this.url(port, path); }

  /** Initializes Vivari's lazily provisioned npm binary and caches its version for this VM session. */
  preparePackageManager(timeoutMs = 120_000, signal?: AbortSignal): Promise<string> {
    this.assertActive();
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    if (this.npmVersion) return Promise.resolve(this.npmVersion);
    if (this.npmPreparation) return this.npmPreparation;
    if (signal?.aborted) return Promise.reject(new DOMException('npm initialization aborted', 'AbortError'));
    const process = this.exec('npm', ['--version'], { timeoutMs });
    const cancel = () => process.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    this.npmPreparation = process.wait().then(result => {
      if (signal?.aborted && result.status === 'cancelled') throw new DOMException('npm initialization aborted', 'AbortError');
      const version = result.stdout.trim().split(/\s+/).at(-1) ?? '';
      if (result.status !== 'completed' || result.exitCode !== 0 || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) {
        const detail = result.stderr.trim() || result.stdout.trim() || result.errors.map(x => x.message).join('; ');
        throw new Error(`npm initialization failed (${result.status}, exit ${result.exitCode})${detail ? `: ${detail}` : ''}`);
      }
      this.npmVersion = version;
      return version;
    }).catch(error => {
      this.npmPreparation = undefined;
      throw error;
    }).finally(() => signal?.removeEventListener('abort', cancel));
    return this.npmPreparation;
  }

  exec(command: string, args: string[] = [], opts: { timeoutMs?: number } = {}): RuntimeProcess {
    this.assertActive();
    const p = new RuntimeProcess(`v${this.nextId++}`, [command, ...args].join(' '));
    const startedAt = Date.now();
    this.diagnostic('info', 'process', 'Vivari process requested', { processId: p.processId, command, argumentCount: args.length });
    const requestedTimeout = opts.timeoutMs ?? this.options.defaultTimeoutMs;
    if (requestedTimeout !== undefined && (!Number.isFinite(requestedTimeout) || requestedTimeout <= 0)) throw new RangeError('timeoutMs must be a positive finite number');
    const timeoutMs = requestedTimeout === undefined ? undefined : Math.min(requestedTimeout, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) { p.fail('resource-limit', 'process limit reached'); return p; }
    this.live.add(p);
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => { p.errors.push({ code: 'timeout', message: `exceeded ${timeoutMs} ms` }); p.kill('timeout'); }, timeoutMs);
    void p.wait().then(() => { if (timer) clearTimeout(timer); this.live.delete(p); });
    void this.ready.then(async () => {
      if (p.status !== 'running' || this.disposed) return undefined;
      return this.vm.spawn(command, args, { cwd: this.cwd });
    }).then(async child => {
      if (!child) return;
      if (p.status !== 'running' || this.disposed) return child.kill();
      p.onKill = () => child.kill();
      let chars = 0;
      const drained = child.output.pipeTo(new WritableStream({ write: d => {
        if (p.status !== 'running') return;
        chars += d.length;
        if (chars > (this.options.maxOutputChars ?? 1_000_000)) { p.fail('resource-limit', 'output limit exceeded'); child.kill(); return; }
        this.diagnosticOutput('process', d, { processId: p.processId, command });
        try { p.stdout.push(d); } catch { /* stream observers are isolated */ }
      } })).catch(error => this.diagnostic('error', 'process', 'Vivari process output stream failed', { processId: p.processId, command, error: String(error) }));
      const code = await child.exit;
      await Promise.race([drained, new Promise(r => setTimeout(r, 500))]);
      p.settle(code === 0 ? 'completed' : 'failed', code);
      this.diagnostic(code === 0 ? 'info' : 'error', 'process', 'Vivari process exited', { processId: p.processId, command, exitCode: code, status: p.status, durationMs: Date.now() - startedAt });
    }).catch(e => { p.fail('runtime-error', String(e)); this.diagnostic('error', 'process', 'Vivari process could not start or complete', { processId: p.processId, command, error: String(e), durationMs: Date.now() - startedAt }); });
    return p;
  }
  onPort(f: (port: number) => void) { this.assertActive(); this.subs.add(f); return () => { this.subs.delete(f); }; }
  waitForPort(port: number, timeoutMs = 30_000): Promise<void> {
    this.assertActive();
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new RangeError('port must be an integer between 1 and 65535');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    timeoutMs = Math.min(timeoutMs, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.ports.has(port)) return Promise.resolve();
    return new Promise((ok, no) => {
      let off = () => {};
      const finish = (error?: Error) => { clearTimeout(t); off(); this.portWaiters.delete(cancel); error ? no(error) : ok(); };
      const cancel = () => finish(new Error('runtime disposed'));
      const t = setTimeout(() => finish(new Error(`port ${port} not ready`)), timeoutMs);
      this.portWaiters.add(cancel);
      off = this.onPort(n => { if (n === port) finish(); });
    });
  }
  /** Asks from inside the VM, so it works whether or not previews are on another origin. */
  async request(port: number, path = '/'): Promise<HttpResponse> {
    this.assertActive();
    if (!this.ports.has(port)) throw new Error('nothing listening on port ' + port);
    const safePath = path.startsWith('/') ? path : `/${path}`;
    const code = `fetch(${JSON.stringify(`http://localhost:${port}${safePath}`)}).then(async r => process.stdout.write(JSON.stringify({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() })))`;
    const r = await this.exec('node', ['-e', code], { timeoutMs: 10_000 }).wait();
    if (r.status !== 'completed') throw new Error('request failed: ' + r.stdout.slice(-200));
    return JSON.parse(r.stdout);
  }
  inspect(): RuntimeInspection { return { ports: [...this.ports], processes: [...this.live].map(p => ({ processId: p.processId, command: p.command, status: p.status })) }; }
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offEvents) { try { off(); } catch { /* best-effort detach */ } }
    this.subs.clear();
    for (const cancel of [...this.portWaiters]) cancel();
    for (const p of [...this.live]) p.kill();
    for (const shell of [...this.shells]) { try { shell.kill(); } catch { /* best-effort */ } }
    try { this.vm.teardown(); this.diagnostic('info', 'runtime', 'Vivari VM teardown requested'); } catch (error) { this.diagnostic('error', 'runtime', 'Vivari VM teardown failed', { error: String(error) }); /* disposal remains terminal */ }
    await Promise.all([...this.live].map(p => p.wait()));
    // VM teardown owns final shell-process termination; do not let a broken provider exit promise hang disposal.
    this.shells.clear(); this.ports.clear();
  }
}
) || target.includes(String.fromCharCode(96))) {
          state.cwdKnown = false;
        } else if (state.cwdKnown) {
          try { state.cwd = VirtualFS.resolve(state.cwd, target); } catch { state.cwdKnown = false; }
        }
        continue;
      }
      if (executable !== 'npm') continue;
      let args = tokens.slice(1);
      let cwd = state.cwd;
      if (args[0] === '--prefix' && args[1]) {
        try { cwd = VirtualFS.resolve(cwd, args[1]); } catch { state.cwdKnown = false; }
        args = args.slice(2);
      }
      const scriptName = npmScriptName(args);
      if (scriptName) void this.diagnoseNpmScript(scriptName, { cwd, cwdKnown: state.cwdKnown, execution: 'shell', shellId });
    }
  }

  private diagnosticOutput(source: string, chunk: string, details: Record<string, unknown> = {}) {
    const clean = chunk.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    for (const line of clean.split(/\r?\n/).filter(value => value.trim())) {
      const level = /\b(error|failed|exception|traceback|fatal|err!)\b/i.test(line) ? 'error' : /\b(warn|warning)\b/i.test(line) ? 'warn' : 'log';
      this.diagnostic(level, source, line, details);
    }
  }
  /** Lexically confines adapter file operations to cwd. The underlying VM must still enforce OS/symlink isolation. */
  private abs(path: string) {
    const candidate = VirtualFS.resolve(this.cwd, path);
    if (candidate !== this.cwd && !candidate.startsWith(this.cwd === '/' ? '/' : `${this.cwd}/`)) throw Object.assign(new Error(`path escapes project root: ${path}`), { code: 'EPERM' });
    return candidate;
  }
  private assertNotProtectedPath(absolute: string) {
    const relative = absolute === this.cwd ? '' : absolute.slice(this.cwd.length + (this.cwd === '/' ? 0 : 1));
    const protectedPart = relative.split('/').filter(Boolean).find(part => part === 'node_modules' || part === '.git' || part === '.vivari');
    if (protectedPart) throw Object.assign(new Error(`protected workspace path cannot be changed through file tools: ${absolute}`), { code: 'EPERM' });
  }
  private async assertNoProtectedDescendants(absolute: string) {
    const visit = async (dir: string) => {
      for (const entry of await this.vm.fs.readdir(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.vivari') {
          throw Object.assign(new Error(`directory contains protected data and cannot be deleted: ${dir}/${entry.name}`), { code: 'EPERM' });
        }
        if (entry.isDirectory()) await visit(`${dir.replace(/\/$/, '')}/${entry.name}`);
      }
    };
    await visit(absolute);
  }
  private async assertNoSymlink(absolute: string) {
    let current = '/';
    for (const part of absolute.split('/').filter(Boolean)) {
      let entries: any[];
      try { entries = await this.vm.fs.readdir(current, { withFileTypes: true }); }
      catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') break;
        throw error;
      }
      const entry = entries.find(item => item.name === part);
      if (!entry) break;
      if (entry.isSymbolicLink?.()) throw Object.assign(new Error(`symbolic links are not allowed in workspace paths: ${absolute}`), { code: 'EPERM' });
      current = current === '/' ? `/${part}` : `${current}/${part}`;
    }
  }
  /** Prefer the filesystem's stat result over Dirent hints when classifying paths.
   * Some VM adapters expose incomplete Dirent metadata; treating a directory as a file
   * makes the IDE try to read paths such as src/frameworks/lit and raises EISDIR.
   */
  private async entryKind(absolute: string, entry: any): Promise<'directory' | 'file' | 'other'> {
    if (entry?.isSymbolicLink?.()) throw new Error(`symbolic links are not exposed by the Vivari workspace adapter: ${absolute}`);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const directory = typeof info.isDirectory === 'function' ? info.isDirectory() : info.isDirectory === true;
      if (directory) return 'directory';
      const file = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      return file ? 'file' : 'other';
    }
    if (typeof entry?.isDirectory === 'function') return entry.isDirectory() ? 'directory' : 'file';
    if (typeof entry?.isDirectory === 'boolean') return entry.isDirectory ? 'directory' : 'file';
    // Unknown entry types are not safe to advertise as readable files.
    return 'other';
  }
  async writeFile(path: string, data: string | Uint8Array) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute);
    const parent = absolute.slice(0, absolute.lastIndexOf('/')) || '/';
    await this.assertNoSymlink(parent);
    await this.vm.fs.mkdir(parent, { recursive: true });
    await this.assertNoSymlink(absolute);
    return this.vm.fs.writeFile(absolute, data);
  }
  async deleteFile(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root as a file'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    return this.vm.fs.rm(absolute, { recursive: false, force: false });
  }
  async deleteDirectory(path: string, recursive = true) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    await this.vm.fs.readdir(absolute, { withFileTypes: true }); // validate directory; ENOTDIR for files
    if (recursive) await this.assertNoProtectedDescendants(absolute);
    return this.vm.fs.rm(absolute, { recursive, force: false });
  }
  async createDirectory(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    return this.vm.fs.mkdir(absolute, { recursive: true });
  }
  async readText(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const isFile = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      if (!isFile) throw Object.assign(new Error(`cannot open workspace directory or non-file as text: ${path}`), { code: 'EISDIR' });
    }
    return this.vm.fs.readFile(absolute, 'utf-8');
  }
  /** Required for dev-server live update in a preview iframe. Returns a detach function. */
  attachPreview(frame: HTMLIFrameElement) {
    this.assertActive();
    let origin = 'unknown'; try { origin = new URL(frame.src).origin; } catch { /* frame may not have navigated yet */ }
    this.diagnostic('info', 'preview', 'Attaching Vivari live preview', { origin });
    const detach = this.vm.attachPreview(frame);
    let attached = true;
    return () => { if (!attached) return; attached = false; try { detach(); this.diagnostic('info', 'preview', 'Vivari live preview detached'); } catch (error) { this.diagnostic('warn', 'preview', 'Vivari preview detach failed', { error: String(error) }); throw error; } };
  }
  /** Interactive shell with stdin, for terminal UIs. */
  async shell(cols: number, rows: number, write: (data: string) => void) {
    this.assertActive(); await this.ready;
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) throw Object.assign(new Error('process limit reached'), { code: 'resource-limit' });
    this.pendingShells++;
    let child: Awaited<ReturnType<VivariLike['spawn']>>;
    try {
      if (this.disposed) throw new Error('runtime disposed');
      child = await this.vm.spawn('sh', [], { cwd: this.cwd, terminal: { cols, rows } });
      if (this.disposed) { child.kill(); throw new Error('runtime disposed'); }
    } finally { this.pendingShells--; }
    const shellId = 'vs' + this.nextId++;
    const shell = { kill: () => child.kill(), exit: child.exit };
    this.shells.add(shell);
    this.diagnostic('info', 'shell', 'Vivari interactive shell started', { shellId, cwd: this.cwd });
    void child.exit.then(code => this.diagnostic(code === 0 ? 'info' : 'error', 'shell', 'Vivari interactive shell exited', { shellId, exitCode: code }))
      .finally(() => this.shells.delete(shell)).catch(error => this.diagnostic('error', 'shell', 'Vivari shell exit signal failed', { shellId, error: String(error) }));
    let outputChars = 0;
    void child.output.pipeTo(new WritableStream({ write: d => {
      outputChars += d.length;
      if (outputChars > (this.options.maxOutputChars ?? 1_000_000)) { child.kill(); throw new Error('runtime output limit exceeded'); }
      this.diagnosticOutput('shell', d, { shellId });
      try { write(d); } catch { /* terminal subscribers are observational */ }
    } })).catch(error => this.diagnostic('error', 'shell', 'Vivari shell output stream failed', { shellId, error: String(error) }));
    const input = child.input.getWriter();
    return {
      send: (d: string) => { if (this.disposed) return Promise.reject(new Error('runtime disposed')); return input.write(d); },
      resize: (c: number, r: number) => { if (!this.disposed) child.resize({ cols: c, rows: r }); },
      exit: child.exit,
      kill: () => child.kill(),
    };
  }
  async list(dir = '.') {
    this.assertActive(); await this.ready;
    const root = this.abs(dir), out: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') await visit(child, rel);
        else if (kind === 'file') out.push(rel);
      }
    };
    await visit(root, ''); return out.sort();
  }
  async listTree() {
    this.assertActive(); await this.ready;
    const root = this.cwd, files: string[] = [], directories: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') { directories.push(rel); await visit(child, rel); }
        else if (kind === 'file') files.push(rel);
      }
    };
    await visit(root, ''); return { files: files.sort(), directories: directories.sort() };
  }
  url(port: number, path = '/') { this.assertActive(); return this.vm.previewUrl(port, path); }
  previewUrl(port: number, path = '/') { return this.url(port, path); }

  /** Initializes Vivari's lazily provisioned npm binary and caches its version for this VM session. */
  preparePackageManager(timeoutMs = 120_000, signal?: AbortSignal): Promise<string> {
    this.assertActive();
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    if (this.npmVersion) return Promise.resolve(this.npmVersion);
    if (this.npmPreparation) return this.npmPreparation;
    if (signal?.aborted) return Promise.reject(new DOMException('npm initialization aborted', 'AbortError'));
    const process = this.exec('npm', ['--version'], { timeoutMs });
    const cancel = () => process.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    this.npmPreparation = process.wait().then(result => {
      if (signal?.aborted && result.status === 'cancelled') throw new DOMException('npm initialization aborted', 'AbortError');
      const version = result.stdout.trim().split(/\s+/).at(-1) ?? '';
      if (result.status !== 'completed' || result.exitCode !== 0 || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) {
        const detail = result.stderr.trim() || result.stdout.trim() || result.errors.map(x => x.message).join('; ');
        throw new Error(`npm initialization failed (${result.status}, exit ${result.exitCode})${detail ? `: ${detail}` : ''}`);
      }
      this.npmVersion = version;
      return version;
    }).catch(error => {
      this.npmPreparation = undefined;
      throw error;
    }).finally(() => signal?.removeEventListener('abort', cancel));
    return this.npmPreparation;
  }

  exec(command: string, args: string[] = [], opts: { timeoutMs?: number } = {}): RuntimeProcess {
    this.assertActive();
    const p = new RuntimeProcess(`v${this.nextId++}`, [command, ...args].join(' '));
    const startedAt = Date.now();
    this.diagnostic('info', 'process', 'Vivari process requested', { processId: p.processId, command, argumentCount: args.length });
    const requestedTimeout = opts.timeoutMs ?? this.options.defaultTimeoutMs;
    if (requestedTimeout !== undefined && (!Number.isFinite(requestedTimeout) || requestedTimeout <= 0)) throw new RangeError('timeoutMs must be a positive finite number');
    const timeoutMs = requestedTimeout === undefined ? undefined : Math.min(requestedTimeout, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) { p.fail('resource-limit', 'process limit reached'); return p; }
    this.live.add(p);
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => { p.errors.push({ code: 'timeout', message: `exceeded ${timeoutMs} ms` }); p.kill('timeout'); }, timeoutMs);
    void p.wait().then(() => { if (timer) clearTimeout(timer); this.live.delete(p); });
    void this.ready.then(async () => {
      if (p.status !== 'running' || this.disposed) return undefined;
      return this.vm.spawn(command, args, { cwd: this.cwd });
    }).then(async child => {
      if (!child) return;
      if (p.status !== 'running' || this.disposed) return child.kill();
      p.onKill = () => child.kill();
      let chars = 0;
      const drained = child.output.pipeTo(new WritableStream({ write: d => {
        if (p.status !== 'running') return;
        chars += d.length;
        if (chars > (this.options.maxOutputChars ?? 1_000_000)) { p.fail('resource-limit', 'output limit exceeded'); child.kill(); return; }
        this.diagnosticOutput('process', d, { processId: p.processId, command });
        try { p.stdout.push(d); } catch { /* stream observers are isolated */ }
      } })).catch(error => this.diagnostic('error', 'process', 'Vivari process output stream failed', { processId: p.processId, command, error: String(error) }));
      const code = await child.exit;
      await Promise.race([drained, new Promise(r => setTimeout(r, 500))]);
      p.settle(code === 0 ? 'completed' : 'failed', code);
      this.diagnostic(code === 0 ? 'info' : 'error', 'process', 'Vivari process exited', { processId: p.processId, command, exitCode: code, status: p.status, durationMs: Date.now() - startedAt });
    }).catch(e => { p.fail('runtime-error', String(e)); this.diagnostic('error', 'process', 'Vivari process could not start or complete', { processId: p.processId, command, error: String(e), durationMs: Date.now() - startedAt }); });
    return p;
  }
  onPort(f: (port: number) => void) { this.assertActive(); this.subs.add(f); return () => { this.subs.delete(f); }; }
  waitForPort(port: number, timeoutMs = 30_000): Promise<void> {
    this.assertActive();
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new RangeError('port must be an integer between 1 and 65535');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    timeoutMs = Math.min(timeoutMs, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.ports.has(port)) return Promise.resolve();
    return new Promise((ok, no) => {
      let off = () => {};
      const finish = (error?: Error) => { clearTimeout(t); off(); this.portWaiters.delete(cancel); error ? no(error) : ok(); };
      const cancel = () => finish(new Error('runtime disposed'));
      const t = setTimeout(() => finish(new Error(`port ${port} not ready`)), timeoutMs);
      this.portWaiters.add(cancel);
      off = this.onPort(n => { if (n === port) finish(); });
    });
  }
  /** Asks from inside the VM, so it works whether or not previews are on another origin. */
  async request(port: number, path = '/'): Promise<HttpResponse> {
    this.assertActive();
    if (!this.ports.has(port)) throw new Error('nothing listening on port ' + port);
    const safePath = path.startsWith('/') ? path : `/${path}`;
    const code = `fetch(${JSON.stringify(`http://localhost:${port}${safePath}`)}).then(async r => process.stdout.write(JSON.stringify({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() })))`;
    const r = await this.exec('node', ['-e', code], { timeoutMs: 10_000 }).wait();
    if (r.status !== 'completed') throw new Error('request failed: ' + r.stdout.slice(-200));
    return JSON.parse(r.stdout);
  }
  inspect(): RuntimeInspection { return { ports: [...this.ports], processes: [...this.live].map(p => ({ processId: p.processId, command: p.command, status: p.status })) }; }
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offEvents) { try { off(); } catch { /* best-effort detach */ } }
    this.subs.clear();
    for (const cancel of [...this.portWaiters]) cancel();
    for (const p of [...this.live]) p.kill();
    for (const shell of [...this.shells]) { try { shell.kill(); } catch { /* best-effort */ } }
    try { this.vm.teardown(); this.diagnostic('info', 'runtime', 'Vivari VM teardown requested'); } catch (error) { this.diagnostic('error', 'runtime', 'Vivari VM teardown failed', { error: String(error) }); /* disposal remains terminal */ }
    await Promise.all([...this.live].map(p => p.wait()));
    // VM teardown owns final shell-process termination; do not let a broken provider exit promise hang disposal.
    this.shells.clear(); this.ports.clear();
  }
}
) || target.includes(String.fromCharCode(96))) continue;
      try { cwd = VirtualFS.resolve(cwd, target); } catch { /* retain last known directory */ }
      continue;
    }
    const launcherIndex = tokens.findIndex(token => VIVARI_NODE_LAUNCHERS.has(token.split(/[\\/]/).at(-1)?.toLowerCase() ?? ''));
    if (launcherIndex < 0) continue;
    const args = tokens.slice(launcherIndex + 1);
    for (let index = 0; index < args.length; index++) {
      const argument = args[index];
      if (argument === '-e' || argument === '--eval' || argument === '-p' || argument === '--print') break;
      if (argument.startsWith('-')) {
        if (['-r', '--require', '--import', '--loader', '--conditions'].includes(argument)) index++;
        continue;
      }
      if (VIVARI_ENTRYPOINT_EXTENSION.test(argument)) {
        return { entrypoint: argument, absolutePath: VirtualFS.resolve(cwd, argument), cwd };
      }
    }
  }
  return undefined;
}

function npmScriptName(args: string[]): string | undefined {
  const first = args[0];
  const name = first === 'run' || first === 'run-script' ? args[1] : first;
  return name && VIVARI_NPM_SCRIPTS.has(name) ? name : undefined;
}

/** Full-VM backend. stderr arrives merged into stdout. Shell isolation is provided by the VM, not this path guard. */
export class VivariRuntime implements DevRuntime {
  readonly capabilities = ['vm-shell', 'process-spawn', 'workspace-filesystem', 'npm-package-manager', 'port-preview', 'live-preview-attachment'] as const;
  private ports = new Set<number>();
  private portWaiters = new Set<() => void>();
  private subs = new Set<(port: number) => void>();
  private live = new Set<RuntimeProcess>();
  private shells = new Set<{ kill(): void; exit: Promise<number> }>();
  private pendingShells = 0;
  private npmVersion?: string;
  private npmPreparation?: Promise<string>;
  private nextId = 1;
  private disposed = false;
  private ready: Promise<unknown>;
  readonly cwd: string;
  private readonly offEvents: Array<() => void> = [];
  constructor(private vm: VivariLike, cwd = '/', private readonly options: VivariRuntimeOptions = {}) {
    for (const key of ['maxOutputChars', 'maxProcesses', 'defaultTimeoutMs', 'maxExecutionTimeoutMs'] as const) {
      const value = options[key];
      const countLimit = key === 'maxOutputChars' || key === 'maxProcesses';
      if (value !== undefined && (!Number.isFinite(value) || value <= 0 || (countLimit && !Number.isSafeInteger(value)))) throw new RangeError(`${key} must be a positive ${countLimit ? 'integer' : 'finite number'}`);
    }
    this.cwd = VirtualFS.resolve('/', cwd);
    this.ready = this.cwd === '/' ? Promise.resolve() : vm.fs.mkdir(this.cwd, { recursive: true });
    this.offEvents.push(vm.on('server-ready', (port: number) => { if (!this.disposed) { this.ports.add(port); this.diagnostic('info', 'server', 'Vivari server is accepting connections', { port }); for (const f of [...this.subs]) { try { f(port); } catch { /* isolate observers */ } } } }));
    this.offEvents.push(vm.on('port', (port: number, kind: string) => { if (kind === 'close') { this.ports.delete(port); this.diagnostic('info', 'server', 'Vivari server port closed', { port }); } }));
    this.diagnostic('info', 'runtime', 'Vivari VM adapter attached', { cwd: this.cwd });
  }
  private assertActive() { if (this.disposed) throw new Error('runtime disposed'); }
  private diagnostic(level: VivariDiagnostic['level'], category: string, message: string, details?: Record<string, unknown>) {
    try { this.options.onDiagnostic?.({ level, category, source: 'vivari.' + category, message: redactDiagnosticText(message).slice(0, 8000), ...(details ? { details: redactDiagnosticValue(details) as Record<string, unknown> } : {}) }); } catch { /* diagnostics are observational and cannot affect VM operation */ }
  }
  private diagnosticOutput(source: string, chunk: string, details: Record<string, unknown> = {}) {
    const clean = chunk.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    for (const line of clean.split(/\r?\n/).filter(value => value.trim())) {
      const level = /\b(error|failed|exception|traceback|fatal|err!)\b/i.test(line) ? 'error' : /\b(warn|warning)\b/i.test(line) ? 'warn' : 'log';
      this.diagnostic(level, source, line, details);
    }
  }
  /** Lexically confines adapter file operations to cwd. The underlying VM must still enforce OS/symlink isolation. */
  private abs(path: string) {
    const candidate = VirtualFS.resolve(this.cwd, path);
    if (candidate !== this.cwd && !candidate.startsWith(this.cwd === '/' ? '/' : `${this.cwd}/`)) throw Object.assign(new Error(`path escapes project root: ${path}`), { code: 'EPERM' });
    return candidate;
  }
  private assertNotProtectedPath(absolute: string) {
    const relative = absolute === this.cwd ? '' : absolute.slice(this.cwd.length + (this.cwd === '/' ? 0 : 1));
    const protectedPart = relative.split('/').filter(Boolean).find(part => part === 'node_modules' || part === '.git' || part === '.vivari');
    if (protectedPart) throw Object.assign(new Error(`protected workspace path cannot be changed through file tools: ${absolute}`), { code: 'EPERM' });
  }
  private async assertNoProtectedDescendants(absolute: string) {
    const visit = async (dir: string) => {
      for (const entry of await this.vm.fs.readdir(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.vivari') {
          throw Object.assign(new Error(`directory contains protected data and cannot be deleted: ${dir}/${entry.name}`), { code: 'EPERM' });
        }
        if (entry.isDirectory()) await visit(`${dir.replace(/\/$/, '')}/${entry.name}`);
      }
    };
    await visit(absolute);
  }
  private async assertNoSymlink(absolute: string) {
    let current = '/';
    for (const part of absolute.split('/').filter(Boolean)) {
      let entries: any[];
      try { entries = await this.vm.fs.readdir(current, { withFileTypes: true }); }
      catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') break;
        throw error;
      }
      const entry = entries.find(item => item.name === part);
      if (!entry) break;
      if (entry.isSymbolicLink?.()) throw Object.assign(new Error(`symbolic links are not allowed in workspace paths: ${absolute}`), { code: 'EPERM' });
      current = current === '/' ? `/${part}` : `${current}/${part}`;
    }
  }
  /** Prefer the filesystem's stat result over Dirent hints when classifying paths.
   * Some VM adapters expose incomplete Dirent metadata; treating a directory as a file
   * makes the IDE try to read paths such as src/frameworks/lit and raises EISDIR.
   */
  private async entryKind(absolute: string, entry: any): Promise<'directory' | 'file' | 'other'> {
    if (entry?.isSymbolicLink?.()) throw new Error(`symbolic links are not exposed by the Vivari workspace adapter: ${absolute}`);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const directory = typeof info.isDirectory === 'function' ? info.isDirectory() : info.isDirectory === true;
      if (directory) return 'directory';
      const file = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      return file ? 'file' : 'other';
    }
    if (typeof entry?.isDirectory === 'function') return entry.isDirectory() ? 'directory' : 'file';
    if (typeof entry?.isDirectory === 'boolean') return entry.isDirectory ? 'directory' : 'file';
    // Unknown entry types are not safe to advertise as readable files.
    return 'other';
  }
  async writeFile(path: string, data: string | Uint8Array) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute);
    const parent = absolute.slice(0, absolute.lastIndexOf('/')) || '/';
    await this.assertNoSymlink(parent);
    await this.vm.fs.mkdir(parent, { recursive: true });
    await this.assertNoSymlink(absolute);
    return this.vm.fs.writeFile(absolute, data);
  }
  async deleteFile(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root as a file'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    return this.vm.fs.rm(absolute, { recursive: false, force: false });
  }
  async deleteDirectory(path: string, recursive = true) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path);
    if (absolute === this.cwd) throw Object.assign(new Error('cannot delete the project root'), { code: 'EPERM' });
    this.assertNotProtectedPath(absolute);
    await this.assertNoSymlink(absolute);
    await this.vm.fs.readdir(absolute, { withFileTypes: true }); // validate directory; ENOTDIR for files
    if (recursive) await this.assertNoProtectedDescendants(absolute);
    return this.vm.fs.rm(absolute, { recursive, force: false });
  }
  async createDirectory(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    return this.vm.fs.mkdir(absolute, { recursive: true });
  }
  async readText(path: string) {
    this.assertActive(); await this.ready;
    const absolute = this.abs(path); this.assertNotProtectedPath(absolute); await this.assertNoSymlink(absolute);
    if (this.vm.fs.stat) {
      const info = await this.vm.fs.stat(absolute);
      const isFile = typeof info.isFile === 'function' ? info.isFile() : info.isFile === true;
      if (!isFile) throw Object.assign(new Error(`cannot open workspace directory or non-file as text: ${path}`), { code: 'EISDIR' });
    }
    return this.vm.fs.readFile(absolute, 'utf-8');
  }
  /** Required for dev-server live update in a preview iframe. Returns a detach function. */
  attachPreview(frame: HTMLIFrameElement) {
    this.assertActive();
    let origin = 'unknown'; try { origin = new URL(frame.src).origin; } catch { /* frame may not have navigated yet */ }
    this.diagnostic('info', 'preview', 'Attaching Vivari live preview', { origin });
    const detach = this.vm.attachPreview(frame);
    let attached = true;
    return () => { if (!attached) return; attached = false; try { detach(); this.diagnostic('info', 'preview', 'Vivari live preview detached'); } catch (error) { this.diagnostic('warn', 'preview', 'Vivari preview detach failed', { error: String(error) }); throw error; } };
  }
  /** Interactive shell with stdin, for terminal UIs. */
  async shell(cols: number, rows: number, write: (data: string) => void) {
    this.assertActive(); await this.ready;
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) throw Object.assign(new Error('process limit reached'), { code: 'resource-limit' });
    this.pendingShells++;
    let child: Awaited<ReturnType<VivariLike['spawn']>>;
    try {
      if (this.disposed) throw new Error('runtime disposed');
      child = await this.vm.spawn('sh', [], { cwd: this.cwd, terminal: { cols, rows } });
      if (this.disposed) { child.kill(); throw new Error('runtime disposed'); }
    } finally { this.pendingShells--; }
    const shellId = 'vs' + this.nextId++;
    const shell = { kill: () => child.kill(), exit: child.exit };
    this.shells.add(shell);
    this.diagnostic('info', 'shell', 'Vivari interactive shell started', { shellId, cwd: this.cwd });
    void child.exit.then(code => this.diagnostic(code === 0 ? 'info' : 'error', 'shell', 'Vivari interactive shell exited', { shellId, exitCode: code }))
      .finally(() => this.shells.delete(shell)).catch(error => this.diagnostic('error', 'shell', 'Vivari shell exit signal failed', { shellId, error: String(error) }));
    let outputChars = 0;
    void child.output.pipeTo(new WritableStream({ write: d => {
      outputChars += d.length;
      if (outputChars > (this.options.maxOutputChars ?? 1_000_000)) { child.kill(); throw new Error('runtime output limit exceeded'); }
      this.diagnosticOutput('shell', d, { shellId });
      try { write(d); } catch { /* terminal subscribers are observational */ }
    } })).catch(error => this.diagnostic('error', 'shell', 'Vivari shell output stream failed', { shellId, error: String(error) }));
    const input = child.input.getWriter();
    return {
      send: (d: string) => { if (this.disposed) return Promise.reject(new Error('runtime disposed')); return input.write(d); },
      resize: (c: number, r: number) => { if (!this.disposed) child.resize({ cols: c, rows: r }); },
      exit: child.exit,
      kill: () => child.kill(),
    };
  }
  async list(dir = '.') {
    this.assertActive(); await this.ready;
    const root = this.abs(dir), out: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') await visit(child, rel);
        else if (kind === 'file') out.push(rel);
      }
    };
    await visit(root, ''); return out.sort();
  }
  async listTree() {
    this.assertActive(); await this.ready;
    const root = this.cwd, files: string[] = [], directories: string[] = [];
    await this.assertNoSymlink(root);
    const visit = async (absolute: string, relative: string) => {
      for (const e of await this.vm.fs.readdir(absolute, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === '.vivari') continue;
        const rel = relative ? `${relative}/${e.name}` : e.name;
        const child = this.abs(`${absolute}/${e.name}`);
        const kind = await this.entryKind(child, e);
        if (kind === 'directory') { directories.push(rel); await visit(child, rel); }
        else if (kind === 'file') files.push(rel);
      }
    };
    await visit(root, ''); return { files: files.sort(), directories: directories.sort() };
  }
  url(port: number, path = '/') { this.assertActive(); return this.vm.previewUrl(port, path); }
  previewUrl(port: number, path = '/') { return this.url(port, path); }

  /** Initializes Vivari's lazily provisioned npm binary and caches its version for this VM session. */
  preparePackageManager(timeoutMs = 120_000, signal?: AbortSignal): Promise<string> {
    this.assertActive();
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    if (this.npmVersion) return Promise.resolve(this.npmVersion);
    if (this.npmPreparation) return this.npmPreparation;
    if (signal?.aborted) return Promise.reject(new DOMException('npm initialization aborted', 'AbortError'));
    const process = this.exec('npm', ['--version'], { timeoutMs });
    const cancel = () => process.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    this.npmPreparation = process.wait().then(result => {
      if (signal?.aborted && result.status === 'cancelled') throw new DOMException('npm initialization aborted', 'AbortError');
      const version = result.stdout.trim().split(/\s+/).at(-1) ?? '';
      if (result.status !== 'completed' || result.exitCode !== 0 || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) {
        const detail = result.stderr.trim() || result.stdout.trim() || result.errors.map(x => x.message).join('; ');
        throw new Error(`npm initialization failed (${result.status}, exit ${result.exitCode})${detail ? `: ${detail}` : ''}`);
      }
      this.npmVersion = version;
      return version;
    }).catch(error => {
      this.npmPreparation = undefined;
      throw error;
    }).finally(() => signal?.removeEventListener('abort', cancel));
    return this.npmPreparation;
  }

  exec(command: string, args: string[] = [], opts: { timeoutMs?: number } = {}): RuntimeProcess {
    this.assertActive();
    const p = new RuntimeProcess(`v${this.nextId++}`, [command, ...args].join(' '));
    const startedAt = Date.now();
    this.diagnostic('info', 'process', 'Vivari process requested', { processId: p.processId, command, argumentCount: args.length });
    const requestedTimeout = opts.timeoutMs ?? this.options.defaultTimeoutMs;
    if (requestedTimeout !== undefined && (!Number.isFinite(requestedTimeout) || requestedTimeout <= 0)) throw new RangeError('timeoutMs must be a positive finite number');
    const timeoutMs = requestedTimeout === undefined ? undefined : Math.min(requestedTimeout, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.live.size + this.shells.size + this.pendingShells >= (this.options.maxProcesses ?? 4)) { p.fail('resource-limit', 'process limit reached'); return p; }
    this.live.add(p);
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => { p.errors.push({ code: 'timeout', message: `exceeded ${timeoutMs} ms` }); p.kill('timeout'); }, timeoutMs);
    void p.wait().then(() => { if (timer) clearTimeout(timer); this.live.delete(p); });
    void this.ready.then(async () => {
      if (p.status !== 'running' || this.disposed) return undefined;
      return this.vm.spawn(command, args, { cwd: this.cwd });
    }).then(async child => {
      if (!child) return;
      if (p.status !== 'running' || this.disposed) return child.kill();
      p.onKill = () => child.kill();
      let chars = 0;
      const drained = child.output.pipeTo(new WritableStream({ write: d => {
        if (p.status !== 'running') return;
        chars += d.length;
        if (chars > (this.options.maxOutputChars ?? 1_000_000)) { p.fail('resource-limit', 'output limit exceeded'); child.kill(); return; }
        this.diagnosticOutput('process', d, { processId: p.processId, command });
        try { p.stdout.push(d); } catch { /* stream observers are isolated */ }
      } })).catch(error => this.diagnostic('error', 'process', 'Vivari process output stream failed', { processId: p.processId, command, error: String(error) }));
      const code = await child.exit;
      await Promise.race([drained, new Promise(r => setTimeout(r, 500))]);
      p.settle(code === 0 ? 'completed' : 'failed', code);
      this.diagnostic(code === 0 ? 'info' : 'error', 'process', 'Vivari process exited', { processId: p.processId, command, exitCode: code, status: p.status, durationMs: Date.now() - startedAt });
    }).catch(e => { p.fail('runtime-error', String(e)); this.diagnostic('error', 'process', 'Vivari process could not start or complete', { processId: p.processId, command, error: String(e), durationMs: Date.now() - startedAt }); });
    return p;
  }
  onPort(f: (port: number) => void) { this.assertActive(); this.subs.add(f); return () => { this.subs.delete(f); }; }
  waitForPort(port: number, timeoutMs = 30_000): Promise<void> {
    this.assertActive();
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new RangeError('port must be an integer between 1 and 65535');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
    timeoutMs = Math.min(timeoutMs, this.options.maxExecutionTimeoutMs ?? 300_000);
    if (this.ports.has(port)) return Promise.resolve();
    return new Promise((ok, no) => {
      let off = () => {};
      const finish = (error?: Error) => { clearTimeout(t); off(); this.portWaiters.delete(cancel); error ? no(error) : ok(); };
      const cancel = () => finish(new Error('runtime disposed'));
      const t = setTimeout(() => finish(new Error(`port ${port} not ready`)), timeoutMs);
      this.portWaiters.add(cancel);
      off = this.onPort(n => { if (n === port) finish(); });
    });
  }
  /** Asks from inside the VM, so it works whether or not previews are on another origin. */
  async request(port: number, path = '/'): Promise<HttpResponse> {
    this.assertActive();
    if (!this.ports.has(port)) throw new Error('nothing listening on port ' + port);
    const safePath = path.startsWith('/') ? path : `/${path}`;
    const code = `fetch(${JSON.stringify(`http://localhost:${port}${safePath}`)}).then(async r => process.stdout.write(JSON.stringify({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() })))`;
    const r = await this.exec('node', ['-e', code], { timeoutMs: 10_000 }).wait();
    if (r.status !== 'completed') throw new Error('request failed: ' + r.stdout.slice(-200));
    return JSON.parse(r.stdout);
  }
  inspect(): RuntimeInspection { return { ports: [...this.ports], processes: [...this.live].map(p => ({ processId: p.processId, command: p.command, status: p.status })) }; }
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offEvents) { try { off(); } catch { /* best-effort detach */ } }
    this.subs.clear();
    for (const cancel of [...this.portWaiters]) cancel();
    for (const p of [...this.live]) p.kill();
    for (const shell of [...this.shells]) { try { shell.kill(); } catch { /* best-effort */ } }
    try { this.vm.teardown(); this.diagnostic('info', 'runtime', 'Vivari VM teardown requested'); } catch (error) { this.diagnostic('error', 'runtime', 'Vivari VM teardown failed', { error: String(error) }); /* disposal remains terminal */ }
    await Promise.all([...this.live].map(p => p.wait()));
    // VM teardown owns final shell-process termination; do not let a broken provider exit promise hang disposal.
    this.shells.clear(); this.ports.clear();
  }
}
