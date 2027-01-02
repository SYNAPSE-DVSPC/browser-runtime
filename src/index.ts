import { VirtualFS, Snapshot } from './vfs.js';
import { ExecutionEngine, WorkerJsEngine } from './engine.js';
import { install } from './npm.js';
import { compile } from './transform.js';
import { HMRManager, HMROptions } from './hmr.js';
import { resolveRuntimeConfig, RuntimeConfigOptions, ResolvedRuntimeConfig } from './runtime-config.js';
import { templates } from './templates.js';
export * from './templates.js';
export * from './vivari.js';
export * from './languages.js';
export * from './projects.js';
export * from './project-intelligence.js';
export * from './mini-browser.js';
export * from './remote-browser.js';
export * from './python-server.js';
export * from './devtools.js';
export * from './npm.js';
export * from './vfs.js';
export * from './engine.js';
export * from './hmr.js';
export * from './runtime-config.js';
export * from './lifecycle.js';

export type Status = 'running' | 'completed' | 'failed' | 'cancelled' | 'timeout';
export interface Diagnostic { code: 'unsupported-capability' | 'runtime-error' | 'timeout' | 'resource-limit' | 'workspace-conflict'; message: string }
export interface ExecutionResult { processId: string; command: string; exitCode: number | null; status: Status; stdout: string; stderr: string; durationMs: number; errors: Diagnostic[] }
export interface Options { engine?: ExecutionEngine; timeoutMs?: number; npmTimeoutMs?: number; maxProcesses?: number; maxOutputChars?: number; maxFileBytes?: number; maxWorkspaceBytes?: number; maxFiles?: number; maxExecutionTimeoutMs?: number; workspaceId?: string; env?: Record<string, string>; fetch?: typeof fetch }
export interface HttpResponse { status: number; headers: Record<string, string>; body: string }
export type HttpRequestChunk = string | Uint8Array;
export type HttpRequestBody = HttpRequestChunk | Iterable<HttpRequestChunk> | AsyncIterable<HttpRequestChunk>;
export interface HttpRequestOptions { method?: string; headers?: Record<string, string>; body?: HttpRequestBody; timeoutMs?: number }

function idb<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable in this environment'));
  return new Promise((ok, no) => {
    const o = indexedDB.open('browser-runtime', 1);
    o.onupgradeneeded = () => { if (!o.result.objectStoreNames.contains('fs')) o.result.createObjectStore('fs'); };
    o.onerror = () => no(o.error ?? new Error('failed to open IndexedDB'));
    o.onsuccess = () => {
      const db = o.result;
      let tx: IDBTransaction, r: IDBRequest<T>;
      try { tx = db.transaction('fs', mode); r = f(tx.objectStore('fs')); } catch (e) { db.close(); no(e); return; }
      tx.oncomplete = () => { db.close(); ok(r.result); };
      tx.onabort = () => { db.close(); no(tx.error ?? new Error('IndexedDB transaction aborted')); };
      tx.onerror = () => { db.close(); no(tx.error ?? new Error('IndexedDB transaction failed')); };
    };
  });
}

export class Stream {
  text = '';
  private closed = false;
  private subs = new Set<(d: string) => void>();
  push(d: string) {
    if (this.closed) return;
    this.text += d;
    for (const f of [...this.subs]) { try { f(d); } catch { /* isolate output observers */ } }
  }
  subscribe(f: (d: string) => void) {
    if (this.text) { try { f(this.text); } catch { /* observer errors do not affect the process */ } }
    if (this.closed) return () => {};
    this.subs.add(f); return () => { this.subs.delete(f); };
  }
  close() { this.closed = true; this.subs.clear(); }
}

export class RuntimeProcess {
  readonly stdout = new Stream();
  readonly stderr = new Stream();
  readonly errors: Diagnostic[] = [];
  status: Status = 'running';
  exitCode: number | null = null;
  onKill = () => {};
  onServerListen = () => {};
  serverListening() { try { this.onServerListen(); } catch { /* isolate lifecycle observers */ } }
  private started = performance.now();
  private resolve!: (r: ExecutionResult) => void;
  private done = new Promise<ExecutionResult>(r => { this.resolve = r; });
  constructor(readonly processId: string, readonly command: string) {}
  settle(status: Status, exitCode: number | null) {
    if (this.status !== 'running') return;
    this.status = status; this.exitCode = exitCode;
    this.stdout.close(); this.stderr.close();
    this.resolve({ processId: this.processId, command: this.command, exitCode, status, stdout: this.stdout.text, stderr: this.stderr.text, durationMs: performance.now() - this.started, errors: this.errors });
  }
  fail(code: Diagnostic['code'], message: string, exitCode = 1) {
    if (this.status !== 'running') return;
    this.errors.push({ code, message }); this.stderr.push(message + '\n'); this.settle('failed', exitCode);
  }
  kill(status: 'cancelled' | 'timeout' = 'cancelled') { if (this.status === 'running') { try { this.onKill(); } catch { /* settlement must not depend on backend cleanup */ } finally { this.settle(status, null); } } }
  wait() { return this.done; }
}

/** Minimal process/runtime lifecycle contract shared by execution backends. */
export interface RuntimeInspection { ports: number[]; processes: { processId: string; command: string; status: Status }[] }
export interface RuntimeLifecycle { inspect(): RuntimeInspection; dispose(): Promise<void> }
export interface ProcessRuntime extends RuntimeLifecycle { exec(command: string, args?: string[], opts?: { timeoutMs?: number }): RuntimeProcess }
export interface PortPreviewRuntime { onPort(f: (port: number) => void): () => void; waitForPort(port: number, timeoutMs?: number): Promise<void>; request(port: number, path?: string, options?: string | HttpRequestOptions, timeoutMs?: number): Promise<HttpResponse> }
export interface WorkspaceFilesystem { readText(path: string): Promise<string> | string; writeFile(path: string, data: string | Uint8Array): Promise<void> | void; list(dir?: string): Promise<string[]> | string[]; listTree?(): Promise<{ files: string[]; directories: string[] }> | { files: string[]; directories: string[] }; deleteFile?(path: string): Promise<void> | void; deleteDirectory?(path: string, recursive?: boolean): Promise<void> | void; createDirectory?(path: string): Promise<void> | void }
export interface InteractiveShell { shell(cols: number, rows: number, write: (data: string) => void): Promise<{ send(data: string): unknown; resize(cols: number, rows: number): unknown; exit: Promise<number> }> }
export interface PreviewRuntime { previewUrl?(port: number, path?: string): string; url?(port: number, path?: string): string; attachPreview?(frame: HTMLIFrameElement): () => void }
export interface DevRuntime extends ProcessRuntime, PortPreviewRuntime {}

interface PendingRequest { processId: string; port: number; resolve(value: HttpResponse): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout> }

export class BrowserRuntime implements DevRuntime, WorkspaceFilesystem {
  readonly fs: VirtualFS;
  private currentDirectory = '/workspace';
  get cwd() { return this.currentDirectory; }
  set cwd(path: string) {
    const resolved = VirtualFS.resolve('/workspace', path);
    if (resolved !== '/workspace' && !resolved.startsWith('/workspace/')) throw Object.assign(new Error(`path escapes workspace: ${path}`), { code: 'EPERM' });
    this.currentDirectory = resolved;
  }
  readonly workspaceId: string;
  private live = new Set<RuntimeProcess>();
  private background = new Set<Promise<void>>();
  private nextId = 1;
  private disposed = false;
  private servers = new Map<number, { p: RuntimeProcess; send(m: unknown): void }>();
  private pending = new Map<number, PendingRequest>();
  private portSubs = new Set<(port: number) => void>();
  private portWaiters = new Set<() => void>();
  private fsVersions = new Map<string, number>();
  private fsRevision = 0;
  private offFsWatch: () => void;
  private engine: ExecutionEngine;
  private hmrManagers = new Set<HMRManager>();
  private constructor(private o: Options) {
    this.engine = o.engine ?? new WorkerJsEngine();
    this.workspaceId = o.workspaceId ?? (globalThis.crypto?.randomUUID?.() ?? `workspace-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    this.fs = new VirtualFS({
      maxFiles: o.maxFiles ?? 20_000,
      maxFileBytes: o.maxFileBytes ?? 16 * 1024 * 1024,
      maxWorkspaceBytes: o.maxWorkspaceBytes ?? 128 * 1024 * 1024,
    });
    this.fs.mkdir(this.cwd);
    for (const [path] of this.fs.snapshot()) this.fsVersions.set(path, 0);
    this.offFsWatch = this.fs.watch(path => { if (!this.guest) this.noteFsChange(path); });
  }
  static async create(o: Options = {}) {
    for (const key of ['timeoutMs', 'npmTimeoutMs', 'maxProcesses', 'maxOutputChars', 'maxFileBytes', 'maxWorkspaceBytes', 'maxFiles', 'maxExecutionTimeoutMs'] as const) {
      const value = o[key];
      const countLimit = ['maxProcesses', 'maxOutputChars', 'maxFileBytes', 'maxWorkspaceBytes', 'maxFiles'].includes(key);
      if (value !== undefined && (!Number.isFinite(value) || value <= 0 || (countLimit && !Number.isSafeInteger(value)))) throw new RangeError(`${key} must be a positive ${countLimit ? 'integer' : 'finite number'}`);
    }
    if (o.workspaceId !== undefined && (!o.workspaceId.trim() || o.workspaceId.length > 256)) throw new RangeError('workspaceId must contain 1–256 non-whitespace characters');
    return new BrowserRuntime(o);
  }
  get capabilities() { return [...new Set([...this.engine.capabilities, 'worker-js', 'virtual-filesystem', 'npm-client-pure-js', 'http-preview', 'workspace-snapshots', 'runtime-config', 'hmr-coordinator'])]; }
  /** Resolve .synapse/project.yml or browser-runtime.config.* without executing configuration code. */
  resolveConfig(options: RuntimeConfigOptions = {}): Promise<ResolvedRuntimeConfig> {
    this.assertActive();
    return resolveRuntimeConfig({ list: () => this.list(), readText: path => this.readText(path) }, options);
  }
  /** Watch project mutations and publish versioned HMR updates; closes automatically with the runtime. */
  createHMR(options: HMROptions = {}): HMRManager {
    this.assertActive();
    const manager = new HMRManager({
      list: () => this.list(),
      readText: path => this.readText(path),
      watch: listener => this.fs.watch(path => { if (!this.guest) listener(path); }),
    }, options);
    this.hmrManagers.add(manager);
    return manager;
  }
  private assertActive() { if (this.disposed) throw new Error('runtime disposed'); }
  private timeout(requested: number | undefined, fallback: number) {
    const configuredMax = this.o.maxExecutionTimeoutMs;
    const maximum = Number.isFinite(configuredMax) && configuredMax! > 0 ? Math.trunc(configuredMax!) : 300_000;
    const value = requested ?? fallback;
    const safeValue = Number.isFinite(value) && value > 0 ? value : fallback;
    return Math.max(1, Math.min(safeValue, maximum));
  }
  private noteFsChange(path: string) {
    const revision = ++this.fsRevision;
    if (path === '/') {
      this.fsVersions.clear();
      for (const [current] of this.fs.snapshot()) this.fsVersions.set(current, revision);
      return;
    }
    this.fsVersions.set(path, revision);
    const prefix = path + '/';
    for (const key of [...this.fsVersions.keys()]) if (key.startsWith(prefix)) this.fsVersions.set(key, revision);
    if (this.fs.exists(path) && this.fs.stat(path).kind === 'dir') {
      for (const [key] of this.fs.snapshot()) if (key.startsWith(prefix)) this.fsVersions.set(key, revision);
    }
  }
  private track(p: RuntimeProcess) { this.live.add(p); void p.wait().then(() => { this.live.delete(p); this.releaseProcess(p); }); }
  private releaseProcess(p: RuntimeProcess) {
    for (const [port, server] of this.servers) if (server.p === p) this.servers.delete(port);
    for (const [id, pending] of this.pending) if (pending.processId === p.processId) {
      clearTimeout(pending.timer); this.pending.delete(id); pending.reject(new Error(`server process ${p.processId} exited before responding`));
    }
  }
  private settleRequest(id: number, result?: HttpResponse, error?: Error) {
    const item = this.pending.get(id); if (!item) return;
    this.pending.delete(id); clearTimeout(item.timer);
    if (error) item.reject(error); else item.resolve(result!);
  }
  onPort(f: (port: number) => void) { this.assertActive(); this.portSubs.add(f); return () => { this.portSubs.delete(f); }; }
  request(port: number, url = '/', methodOrOptions: string | HttpRequestOptions = 'GET', timeoutMs = 5000): Promise<HttpResponse> {
    this.assertActive();
    const options: HttpRequestOptions = typeof methodOrOptions === 'string' ? { method: methodOrOptions } : (methodOrOptions ?? {});
    timeoutMs = this.timeout(options.timeoutMs ?? timeoutMs, 5000);
    const method = String(options.method ?? 'GET').toUpperCase();
    const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([name, value]) => [name.toLowerCase(), String(value)]));
    const inputBody = options.body;
    const server = this.servers.get(port), id = this.nextId++;
    if (!server || server.p.status !== 'running') return Promise.reject(new Error('nothing listening on port ' + port));
    const prepareBody = async (): Promise<string | Uint8Array | Uint8Array[] | undefined> => {
      if (inputBody === undefined) return undefined;
      if (typeof inputBody === 'string') return inputBody;
      if (inputBody instanceof Uint8Array) return inputBody.slice();
      if (!inputBody || (typeof (inputBody as AsyncIterable<HttpRequestChunk>)[Symbol.asyncIterator] !== 'function' &&
          typeof (inputBody as Iterable<HttpRequestChunk>)[Symbol.iterator] !== 'function')) {
        throw new TypeError('request body must be a string, Uint8Array, or iterable of body chunks');
      }
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      for await (const chunk of inputBody as AsyncIterable<HttpRequestChunk>) {
        if (typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) {
          throw new TypeError('request body chunks must be strings or Uint8Array values');
        }
        const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk.slice();
        totalBytes += bytes.byteLength;
        if (totalBytes > 16 * 1024 * 1024) throw new RangeError('streamed request body exceeds the 16 MiB limit');
        if (bytes.byteLength) chunks.push(bytes);
      }
      return chunks;
    };
    return new Promise<HttpResponse>((resolve, reject) => {
      const timer = setTimeout(() => this.settleRequest(id, undefined, new Error('request timed out after ' + timeoutMs + ' ms')), timeoutMs);
      // Track the request while its iterable body is being consumed too, so the
      // timeout and process/runtime disposal cover preparation as well as dispatch.
      this.pending.set(id, { processId: server.p.processId, port, resolve, reject, timer });
      void prepareBody().then(body => {
        if (!this.pending.has(id)) return;
        try { server.send({ type: 'request', id, port, url, method, headers, ...(body === undefined ? {} : { body }) }); }
        catch (e) { this.settleRequest(id, undefined, e instanceof Error ? e : new Error(String(e))); }
      }, error => {
        this.settleRequest(id, undefined, error instanceof Error ? error : new Error(String(error)));
      });
    });
  }
  /** Resolves when something listens on the port; rejects after timeoutMs. */
  waitForPort(port: number, timeoutMs = 30_000): Promise<void> {
    this.assertActive();
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new RangeError('port must be an integer between 1 and 65535');
    timeoutMs = this.timeout(timeoutMs, 30_000);
    if (this.servers.has(port)) return Promise.resolve();
    return new Promise((ok, no) => {
      let off = () => {};
      const finish = (error?: Error) => { clearTimeout(t); off(); this.portWaiters.delete(cancel); error ? no(error) : ok(); };
      const cancel = () => finish(new Error('runtime disposed'));
      const t = setTimeout(() => finish(new Error(`port ${port} not ready`)), timeoutMs);
      this.portWaiters.add(cancel);
      off = this.onPort(n => { if (n === port) finish(); });
    });
  }
  inspect() { return { ports: [...this.servers.keys()], processes: [...this.live].map(p => ({ processId: p.processId, command: p.command, status: p.status })) }; }
  readText(path: string) { this.assertActive(); const absolute = this.path(path); this.assertMutableWorkspacePath(absolute); return this.fs.readText(absolute); }
  writeFile(path: string, data: string | Uint8Array) {
    this.assertActive();
    const absolute = this.path(path); this.assertMutableWorkspacePath(absolute);
    const parent = absolute.slice(0, absolute.lastIndexOf('/')) || '/';
    if (!this.fs.exists(parent)) this.fs.mkdir(parent, { recursive: true });
    this.fs.writeFile(absolute, data);
  }
  private assertMutableWorkspacePath(absolute: string) {
    const relative = absolute.slice('/workspace/'.length);
    const protectedPart = relative.split('/').filter(Boolean).find(part => part === 'node_modules' || part === '.git' || part === '.vivari');
    if (protectedPart) throw Object.assign(new Error(`protected workspace path is unavailable through file tools: ${absolute}`), { code: 'EPERM' });
  }
  private assertNoProtectedDescendants(absolute: string) {
    const visit = (directory: string) => {
      for (const name of this.fs.readdir(directory)) {
        const child = VirtualFS.resolve(directory, name);
        if (name === 'node_modules' || name === '.git' || name === '.vivari') {
          throw Object.assign(new Error(`directory contains protected data and cannot be deleted: ${child}`), { code: 'EPERM' });
        }
        if (this.fs.stat(child).kind === 'dir') visit(child);
      }
    };
    visit(absolute);
  }
  deleteFile(path: string) {
    this.assertActive();
    const absolute = this.path(path);
    if (absolute === '/workspace') throw Object.assign(new Error('cannot delete the workspace root'), { code: 'EPERM' });
    this.assertMutableWorkspacePath(absolute);
    if (this.fs.stat(absolute).kind === 'dir') throw Object.assign(new Error(`not a file: ${path}`), { code: 'EISDIR' });
    this.fs.rm(absolute, { recursive: false });
  }
  deleteDirectory(path: string, recursive = true) {
    this.assertActive();
    const absolute = this.path(path);
    if (absolute === '/workspace') throw Object.assign(new Error('cannot delete the workspace root'), { code: 'EPERM' });
    this.assertMutableWorkspacePath(absolute);
    if (this.fs.stat(absolute).kind !== 'dir') throw Object.assign(new Error(`not a directory: ${path}`), { code: 'ENOTDIR' });
    if (recursive) this.assertNoProtectedDescendants(absolute);
    this.fs.rm(absolute, { recursive });
  }
  createDirectory(path: string) {
    this.assertActive();
    const absolute = this.path(path);
    this.assertMutableWorkspacePath(absolute);
    if (absolute === '/workspace') return;
    this.fs.mkdir(absolute, { recursive: true });
  }
  list(dir = '.') {
    this.assertActive();
    const root = this.path(dir), out: string[] = [];
    const visit = (current: string, relative: string) => {
      for (const name of this.fs.readdir(current)) {
        if (name === 'node_modules' || name === '.git' || name === '.vivari') continue;
        const absolute = VirtualFS.resolve(current, name), rel = relative ? `${relative}/${name}` : name;
        if (this.fs.stat(absolute).kind === 'dir') visit(absolute, rel); else out.push(rel);
      }
    };
    visit(root, ''); return out.sort();
  }
  listTree() {
    this.assertActive();
    const files: string[] = [], directories: string[] = [];
    const visit = (current: string, relative: string) => {
      for (const name of this.fs.readdir(current)) {
        if (name === 'node_modules' || name === '.git' || name === '.vivari') continue;
        const absolute = VirtualFS.resolve(current, name), rel = relative ? `${relative}/${name}` : name;
        if (this.fs.stat(absolute).kind === 'dir') { directories.push(rel); visit(absolute, rel); } else files.push(rel);
      }
    };
    visit(this.path('.'), ''); return { files: files.sort(), directories: directories.sort() };
  }
  private guest = false;
  /** Restarts on host file changes (not the program's own writes). Reload, not hot module replacement. */
  private watchRun(p: RuntimeProcess, args: string[]) {
    let child: RuntimeProcess | undefined, t: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      if (p.status !== 'running') return;
      child?.kill(); child = this.exec('node', args);
      child.stdout.subscribe(d => p.stdout.push(d)); child.stderr.subscribe(d => p.stderr.push(d));
    };
    this.track(p);
    const off = this.fs.watch(path => { if (!this.guest && !path.includes('/node_modules/')) { clearTimeout(t); t = setTimeout(start, 50); } });
    p.onKill = () => { clearTimeout(t); child?.kill(); };
    void p.wait().then(() => { off(); clearTimeout(t); });
    start();
  }
  bootstrap(name: string) {
    this.assertActive();
    if (!Object.hasOwn(templates, name)) throw new Error('unknown template: ' + name);
    const files = templates[name]!;
    for (const [f, src] of Object.entries(files)) this.fs.writeFile(this.path(f), src);
  }
  private persistenceKey(name: string): IDBValidKey {
    if (typeof name !== 'string' || !name.trim() || name.length > 256) throw new RangeError('snapshot name must contain 1–256 non-whitespace characters');
    // Compound IndexedDB keys avoid collisions between workspace IDs and snapshot names.
    return ['workspace', this.workspaceId, name];
  }
  async save(name = 'default') {
    this.assertActive();
    const key = this.persistenceKey(name);
    await idb('readwrite', s => s.put(this.fs.snapshot(), key));
  }
  async load(name = 'default') {
    this.assertActive();
    const key = this.persistenceKey(name);
    const snap = await idb<Snapshot | undefined>('readonly', s => s.get(key));
    if (snap) this.fs.restore(snap);
    return !!snap;
  }

  private linkServerListening(child: RuntimeProcess, owner: RuntimeProcess) {
    const previous = child.onServerListen;
    child.onServerListen = () => { previous(); owner.serverListening(); };
  }
  private async npm(p: RuntimeProcess, [sub, ...rest]: string[], timeoutMs: number) {
    this.track(p);
    const inheritedServerListen = p.onServerListen;
    const abort = new AbortController();
    let child: RuntimeProcess | undefined, outputChars = 0;
    const forward = (stream: Stream, data: string) => {
      if (p.status !== 'running') return;
      outputChars += data.length;
      if (outputChars > (this.o.maxOutputChars ?? 1_000_000)) { p.fail('resource-limit', 'output limit exceeded'); abort.abort(); child?.kill(); }
      else stream.push(data);
    };
    const timer = setTimeout(() => { p.errors.push({ code: 'timeout', message: `exceeded ${timeoutMs} ms` }); p.kill('timeout'); }, timeoutMs);
    p.onServerListen = () => { clearTimeout(timer); inheritedServerListen(); };
    p.onKill = () => { abort.abort(); child?.kill(); };
    try {
      const file = this.path('package.json');
      const pkg = this.fs.exists(file) ? JSON.parse(this.fs.readText(file)) : {};
      if (sub === 'install' || sub === 'i') {
        const add = Object.fromEntries(this.operands(rest).map(s => { const at = s.lastIndexOf('@'); return at > 0 ? [s.slice(0, at), s.slice(at + 1)] : [s, 'latest']; }));
        const f = this.o.fetch ?? fetch;
        const before = this.fs.snapshot();
        let got: Record<string, string>;
        try {
          got = await install(this.fs, this.cwd, { ...pkg.dependencies, ...pkg.devDependencies, ...add }, m => forward(p.stdout, m + '\n'), (u, o) => f(u, { ...o, signal: abort.signal }));
        } catch (error) {
          this.fs.restore(before);
          throw error;
        }
        if (p.status !== 'running') { this.fs.restore(before); return; }
        for (const [n, r] of Object.entries(add)) (pkg.dependencies ??= {})[n] = r === 'latest' ? '^' + got[n] : r;
        this.fs.writeFile(file, JSON.stringify(pkg, null, 2));
        p.settle('completed', 0);
      } else if (sub === 'run' || sub === 'test' || sub === 'start') {
        const name = sub === 'run' ? rest[0] ?? '' : sub, script: string | undefined = pkg.scripts?.[name];
        if (!script) throw new Error('missing script: ' + name);
        if (/[&;|<>"']/.test(script)) {
          const r = await this.shell(script, p);
          if (p.status === 'running') { forward(p.stdout, r.stdout); forward(p.stderr, r.stderr); p.errors.push(...r.errors); if (p.status === 'running') p.settle(r.status, r.exitCode); }
        } else {
          const [cmd = '', ...args] = script.trim().split(/\s+/); child = this.exec(cmd, args);
          this.linkServerListening(child, p);
          p.onKill = () => { abort.abort(); child?.kill(); };
          child.stdout.subscribe(d => forward(p.stdout, d)); child.stderr.subscribe(d => forward(p.stderr, d));
          const r = await child.wait();
          if (p.status === 'running') { p.errors.push(...r.errors); p.settle(r.status, r.exitCode); }
        }
      } else p.fail('unsupported-capability', `npm ${sub}: not supported`, 127);
    } catch (e) { if (p.status === 'running') p.fail('runtime-error', 'npm: ' + (e as Error).message); }
    finally { clearTimeout(timer); }
  }
  private path(p: string | undefined) {
    if (p === undefined) throw new Error('missing operand');
    const resolved = VirtualFS.resolve(this.cwd, p);
    if (resolved !== '/workspace' && !resolved.startsWith('/workspace/')) throw Object.assign(new Error(`path escapes workspace: ${p}`), { code: 'EPERM' });
    return resolved;
  }
  private operands(a: string[], flags: string[] = []) {
    const bad = a.find(x => x.startsWith('-') && !flags.includes(x));
    if (bad) throw new Error('unsupported option: ' + bad);
    return a.filter(x => !x.startsWith('-'));
  }
  private builtins: Record<string, (a: string[]) => string> = {
    pwd: () => this.cwd + '\n',
    cd: a => { const d = this.path(a[0] ?? '/workspace'); if (this.fs.stat(d).kind !== 'dir') throw new Error('not a directory: ' + d); this.cwd = d; return ''; },
    ls: a => this.fs.readdir(this.path(this.operands(a)[0] ?? '.')).map(n => n + '\n').join(''),
    mkdir: a => { this.operands(a, ['-p']).forEach(p => this.fs.mkdir(this.path(p), { recursive: a.includes('-p') })); return ''; },
    cat: a => this.operands(a).map(p => this.fs.readText(this.path(p))).join(''),
    touch: a => { this.operands(a).forEach(p => { const f = this.path(p); if (!this.fs.exists(f)) this.fs.writeFile(f, ''); }); return ''; },
    rm: a => { this.operands(a, ['-r', '-f', '-rf']).forEach(p => { const f = this.path(p); if (a.some(x => /^-r?f$/.test(x)) && !this.fs.exists(f)) return; this.fs.rm(f, { recursive: a.some(x => x.startsWith('-r')) }); }); return ''; },
    cp: a => { const [from, to] = this.operands(a); this.fs.writeFile(this.path(to), this.fs.readFile(this.path(from))); return ''; },
    mv: a => { const [from, to] = this.operands(a); this.fs.rename(this.path(from), this.path(to)); return ''; },
    echo: a => a.join(' ') + '\n',
    clear: () => '\x1b[2J',
  };

  exec(command: string, args: string[] = [], opts: { timeoutMs?: number } = {}): RuntimeProcess {
    this.assertActive();
    const p = new RuntimeProcess(`p${this.nextId++}`, [command, ...args].join(' '));
    if (this.live.size >= (this.o.maxProcesses ?? 4)) { p.fail('resource-limit', 'process limit reached'); return p; }
    if (command === 'node' && args[0] === '--watch') this.watchRun(p, args.slice(1));
    else if (command === 'node') this.node(p, args, this.timeout(opts.timeoutMs, this.o.timeoutMs ?? 10_000));
    else if (command === 'npm') {
      const task = this.npm(p, args, this.timeout(opts.timeoutMs, this.o.npmTimeoutMs ?? 120_000));
      this.background.add(task);
      void task.finally(() => this.background.delete(task));
    }
    else if (Object.hasOwn(this.builtins, command)) {
      try { p.stdout.push(this.builtins[command]!(args)); p.settle('completed', 0); }
      catch (e) { p.fail('runtime-error', `${command}: ${(e as Error).message}`); }
    } else p.fail('unsupported-capability', `${command}: not supported`, 127);
    return p;
  }

  private node(p: RuntimeProcess, args: string[], timeoutMs: number) {
    const [script, ...rest] = args;
    if (!script || script.startsWith('-')) return p.fail('unsupported-capability', 'node: only "node <file>" is supported');
    const entry = this.path(script);
    if (!this.fs.exists(entry)) return p.fail('runtime-error', 'node: cannot find ' + entry);
    const files: Record<string, Uint8Array> = {}, dirs: string[] = [];
    const processVersions = new Map(this.fsVersions);
    for (const [k, e] of this.fs.snapshot()) {
      if (k !== '/workspace' && !k.startsWith('/workspace/')) continue;
      if (e.kind === 'file') files[k] = e.data; else dirs.push(k);
    }
    let chars = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const h: ReturnType<ExecutionEngine['spawn']> = this.engine.spawn({ entry, args: rest, cwd: this.cwd, env: { ...this.o.env }, files, dirs, compiled: compile(files) }, ev => {
        if (p.status !== 'running') return;
        if (ev.type === 'exit') p.settle(ev.code === 0 ? 'completed' : 'failed', ev.code);
        else if (ev.type === 'listen') {
          clearTimeout(timer);
          const existing = this.servers.get(ev.port);
          if (existing && existing.p.status === 'running' && existing.p !== p) { p.fail('runtime-error', `port ${ev.port} is already in use`); p.onKill(); return; }
          this.servers.set(ev.port, { p, send: m => h.send(m) });
          p.serverListening();
          for (const f of [...this.portSubs]) { try { f(ev.port); } catch { /* isolate observers */ } }
        }
        else if (ev.type === 'close') {
          if (this.servers.get(ev.port)?.p === p) this.servers.delete(ev.port);
          for (const [id, pending] of this.pending) if (pending.port === ev.port && pending.processId === p.processId) {
            this.settleRequest(id, undefined, new Error(`server on port ${ev.port} closed before responding`));
          }
        }
        else if (ev.type === 'response') this.settleRequest(ev.id, ev);
        else if (ev.type === 'mkdir' || ev.type === 'write') {
          if (ev.path !== '/workspace' && !ev.path.startsWith('/workspace/')) {
            p.fail('runtime-error', `filesystem path escapes workspace: ${ev.path}`); p.onKill(); return;
          }
          const expected = processVersions.get(ev.path) ?? 0, actual = this.fsVersions.get(ev.path) ?? 0;
          if (actual !== expected) {
            p.fail('workspace-conflict', `workspace write conflict at ${ev.path}; another process or editor changed this path after this process started`);
            p.onKill(); return;
          }
          this.guest = true;
          try {
            if (ev.type === 'mkdir') this.fs.mkdir(ev.path, { recursive: true });
            else this.fs.writeFile(ev.path, ev.data);
            this.noteFsChange(ev.path);
            processVersions.set(ev.path, this.fsVersions.get(ev.path) ?? this.fsRevision);
          } catch (e) { p.fail('runtime-error', String(e)); p.onKill(); }
          finally { this.guest = false; }
        }
        else if (ev.type === 'stdout' || ev.type === 'stderr') {
          chars += ev.data.length;
          if (chars > (this.o.maxOutputChars ?? 1_000_000)) { p.fail('resource-limit', 'output limit exceeded'); p.onKill(); }
          else p[ev.type].push(ev.data);
        }
      });
      p.onKill = () => h.kill();
    } catch (e) { return p.fail('runtime-error', 'engine failed to start: ' + e); }
    this.track(p);
    timer = setTimeout(() => { if (p.status === 'running') { p.errors.push({ code: 'timeout', message: `exceeded ${timeoutMs} ms` }); p.kill('timeout'); } }, timeoutMs);
    void p.wait().then(() => { clearTimeout(timer); });
  }

  /** Supports && ; > >> and quotes. No pipes, globs, variables or background jobs. */
  async shell(line: string, owner?: RuntimeProcess): Promise<ExecutionResult> {
    const re = /&&|>>|[>;|&]|"[^"]*"|'[^']*'|[^\s;&|>"']+/g;
    const tokens: string[] = line.match(re) ?? [];
    const total: ExecutionResult = { processId: 'shell', command: line, exitCode: 0, status: 'completed', stdout: '', stderr: '', durationMs: 0, errors: [] };
    const refuse = (message: string) => ({ ...total, exitCode: 2, status: 'failed' as const, stderr: message + '\n', errors: [{ code: 'unsupported-capability' as const, message }] });
    if (line.replace(re, '').trim() || tokens.includes('|') || tokens.includes('&')) return refuse('unsupported shell syntax');
    let words: string[] = [], redirect: string | undefined, append = false, active: RuntimeProcess | undefined;
    if (owner) owner.onKill = () => active?.kill();
    for (let i = 0; i <= tokens.length; i++) {
      const t = tokens[i];
      if (t === '>' || t === '>>') {
        const next = tokens[++i];
        if (!next || /^(&&|>>|>|;)$/.test(next)) return refuse('missing redirect target');
        redirect = next.replace(/^(["'])(.*)\1$/, '$2'); append = t === '>>';
      } else if (t !== undefined && t !== '&&' && t !== ';') words.push(t.replace(/^(["'])(.*)\1$/, '$2'));
      else {
        if (words.length) {
          if (owner && owner.status !== 'running') break;
          active = this.exec(words[0]!, words.slice(1));
          if (owner) this.linkServerListening(active, owner);
          const r = await active.wait();
          active = undefined;
          let out = r.stdout;
          Object.assign(total, { exitCode: r.exitCode, status: r.status });
          total.stderr += r.stderr; total.durationMs += r.durationMs; total.errors.push(...r.errors);
          if (redirect !== undefined) {
            try { const f = this.path(redirect); this.fs.writeFile(f, (append && this.fs.exists(f) ? this.fs.readText(f) : '') + out); out = ''; }
            catch (e) { Object.assign(total, { exitCode: 1, status: 'failed' }); total.stderr += `${e}\n`; }
          }
          total.stdout += out;
          if (t === '&&' && total.exitCode !== 0) break;
        }
        words = []; redirect = undefined;
      }
    }
    return total;
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.offFsWatch();
    for (const manager of this.hmrManagers) manager.close();
    this.hmrManagers.clear();
    for (const [id, pending] of this.pending) { clearTimeout(pending.timer); pending.reject(new Error('runtime disposed')); this.pending.delete(id); }
    for (const p of [...this.live]) p.kill('cancelled');
    for (const cancel of [...this.portWaiters]) cancel();
    this.servers.clear(); this.portSubs.clear();
    await Promise.all([...this.live].map(p => p.wait()));
    await Promise.allSettled([...this.background]);
  }
}
