export type HMRChangeKind = 'update' | 'reload';
export type HMRFileChangeType = 'added' | 'changed' | 'deleted';

export interface HMRChange {
  protocol: 'browser-runtime/hmr';
  version: 1;
  sequence: number;
  kind: HMRChangeKind;
  changes: Array<{ path: string; type: HMRFileChangeType }>;
  affectedModules: string[];
  reason: string;
  timestamp: number;
}

export interface HMRSource {
  list(): string[] | Promise<string[]>;
  readText(path: string): string | Promise<string>;
  watch(listener: (path: string) => void): () => void;
}

/** A true result means the adapter has already applied the update and kept the preview consistent. */
export interface HMRAdapter {
  id: string;
  apply(change: Omit<HMRChange, 'kind' | 'reason'>): boolean | Promise<boolean>;
}

export interface HMROptions {
  debounceMs?: number;
  maxFiles?: number;
  maxSourceBytes?: number;
  adapter?: HMRAdapter;
  ignore?: string[];
}

export interface HMRPort {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  start?(): void;
  close?(): void;
}

const SCRIPT = /\.(?:[cm]?[jt]sx?)$/i;
const IGNORED = new Set(['node_modules', '.git', '.vivari', 'dist', 'build', 'coverage', '.next', '.nuxt', '.svelte-kit', '.astro']);

function normalizePath(raw: string): string | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || raw.includes('\\') || raw.includes('\0')) return;
  if (raw === '/' || raw === '/workspace' || raw === '/workspace/') return '';
  const path = raw.replace(/^\/workspace\//, '').replace(/^\//, '');
  const parts = path.split('/');
  if (!path || parts.some(part => !part || part === '.' || part === '..')) return;
  return parts.join('/');
}
function isIgnored(path: string, custom: Set<string>): boolean {
  return path.split('/').some(part => IGNORED.has(part) || custom.has(part));
}
function resolveImport(importer: string, specifier: string, files: Set<string>): string | undefined {
  if (!specifier.startsWith('.')) return;
  const base = (importer.includes('/') ? importer.slice(0, importer.lastIndexOf('/') + 1) : '') + specifier;
  const parts: string[] = [];
  for (const part of base.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  const clean = parts.join('/');
  const substituted = clean.replace(/\.(?:m?js|cjs)$/i, '.ts').replace(/\.jsx$/i, '.tsx');
  const candidates = [clean, substituted, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css'].map(ext => clean + ext),
    ...['index.ts', 'index.tsx', 'index.js', 'index.jsx'].map(name => clean + '/' + name)];
  return candidates.find(path => files.has(path));
}
function importSpecifiers(source: string): string[] {
  const found: string[] = [];
  const pattern = /\b(?:import\s+(?:[^'"]*?\s+from\s*)?|export\s+[^'"]*?\s+from\s*|require\s*\()\s*['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) found.push(match[1]!);
  return found;
}

/**
 * Framework-neutral HMR coordinator. It builds a bounded static dependency graph,
 * debounces workspace changes and delegates in-place updates to a compatible adapter.
 * Without an adapter that confirms an update, it emits a deterministic full-reload event.
 */
export class HMRManager {
  private readonly debounceMs: number;
  private readonly maxFiles: number;
  private readonly maxSourceBytes: number;
  private readonly ignored: Set<string>;
  private readonly listeners = new Set<(change: HMRChange) => void>();
  private readonly pending = new Set<string>();
  private readonly reverseDependencies = new Map<string, Set<string>>();
  private knownFiles = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sequence = 0;
  private closed = false;
  private readonly offWatch: () => void;
  private processing: Promise<void> = Promise.resolve();

  constructor(private readonly source: HMRSource, private readonly options: HMROptions = {}) {
    this.debounceMs = Math.max(20, Math.min(2000, Math.trunc(options.debounceMs ?? 120)));
    this.maxFiles = Math.max(1, Math.min(5000, Math.trunc(options.maxFiles ?? 2000)));
    this.maxSourceBytes = Math.max(1024, Math.min(1024 * 1024, Math.trunc(options.maxSourceBytes ?? 128 * 1024)));
    this.ignored = new Set(options.ignore ?? []);
    this.offWatch = source.watch(path => this.queue(path));
    this.processing = this.refreshGraph();
  }

  subscribe(listener: (change: HMRChange) => void): () => void {
    if (this.closed) throw new Error('HMR manager is closed');
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Connect a MessagePort to a preview host or browser-side HMR client. */
  connect(port: HMRPort): () => void {
    if (this.closed) throw new Error('HMR manager is closed');
    const off = this.subscribe(change => port.postMessage(change));
    const onMessage = (event: MessageEvent) => {
      if (event.data?.protocol === 'browser-runtime/hmr' && event.data?.type === 'ping') {
        port.postMessage({ protocol: 'browser-runtime/hmr', version: 1, type: 'pong', sequence: event.data.sequence });
      }
    };
    port.addEventListener('message', onMessage);
    port.start?.();
    port.postMessage({ protocol: 'browser-runtime/hmr', version: 1, type: 'connected', sequence: this.sequence });
    return () => { off(); port.removeEventListener('message', onMessage); port.close?.(); };
  }

  /** Queue a manually reported file change, useful for non-VirtualFS adapters. */
  notify(path: string) { this.queue(path); }

  /** Flushes queued changes immediately; useful for deterministic tests and host adapters. */
  async flush() {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.processing;
    if (!this.pending.size) return;
    const paths = [...this.pending];
    this.pending.clear();
    this.processing = this.process(paths);
    await this.processing;
  }

  private queue(rawPath: string) {
    if (this.closed) return;
    const path = normalizePath(rawPath);
    if (path === undefined || (path !== '' && isIgnored(path, this.ignored))) return;
    if (path === '') { this.pending.clear(); this.pending.add(''); }
    else if (!this.pending.has('')) this.pending.add(path);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush().catch(() => {}); }, this.debounceMs);
  }

  private async refreshGraph(files?: string[]) {
    const candidates = files ?? (await this.source.list()).map(normalizePath).filter((path): path is string => !!path && !isIgnored(path, this.ignored));
    this.knownFiles = new Set(candidates.slice(0, this.maxFiles));
    this.reverseDependencies.clear();
    for (const file of this.knownFiles) {
      if (!SCRIPT.test(file)) continue;
      let content: string;
      try { content = await this.source.readText(file); } catch { continue; }
      if (new TextEncoder().encode(content).byteLength > this.maxSourceBytes) continue;
      for (const specifier of importSpecifiers(content)) {
        const dependency = resolveImport(file, specifier, this.knownFiles);
        if (!dependency) continue;
        const importers = this.reverseDependencies.get(dependency) ?? new Set<string>();
        importers.add(file);
        this.reverseDependencies.set(dependency, importers);
      }
    }
  }

  private async process(paths: string[]) {
    const listed = (await this.source.list()).map(normalizePath).filter((path): path is string => !!path && !isIgnored(path, this.ignored));
    const currentFiles = new Set(listed.slice(0, this.maxFiles));
    const expanded = new Set<string>();
    for (const path of paths) {
      if (path === '') {
        for (const file of currentFiles) expanded.add(file);
        for (const file of this.knownFiles) expanded.add(file);
        continue;
      }
      const isDirectory = listed.some(file => file.startsWith(path + '/')) || [...this.knownFiles].some(file => file.startsWith(path + '/'));
      if (isDirectory) {
        for (const file of currentFiles) if (file.startsWith(path + '/')) expanded.add(file);
        for (const file of this.knownFiles) if (file.startsWith(path + '/')) expanded.add(file);
      } else expanded.add(path);
    }
    const changes = [...expanded].sort().map(path => ({
      path,
      type: currentFiles.has(path) ? (this.knownFiles.has(path) ? 'changed' : 'added') : 'deleted',
    } satisfies { path: string; type: HMRFileChangeType }));
    if (!changes.length) return;
    const previousReverse = new Map([...this.reverseDependencies].map(([path, importers]) => [path, new Set(importers)]));
    await this.refreshGraph([...currentFiles]);
    const affected = new Set<string>();
    const queue = changes.map(change => change.path);
    while (queue.length) {
      const path = queue.shift()!;
      if (affected.has(path)) continue;
      affected.add(path);
      for (const importer of previousReverse.get(path) ?? []) queue.push(importer);
      for (const importer of this.reverseDependencies.get(path) ?? []) queue.push(importer);
    }
    const payload = {
      protocol: 'browser-runtime/hmr' as const,
      version: 1 as const,
      sequence: ++this.sequence,
      changes,
      affectedModules: [...affected].sort(),
      timestamp: Date.now(),
    };
    const onlyStylesheets = changes.every(change => /\.css$/i.test(change.path));
    const applied = this.options.adapter ? await Promise.resolve(this.options.adapter.apply(payload)).catch(() => false) : onlyStylesheets;
    const kind: HMRChangeKind = applied ? 'update' : 'reload';
    const change: HMRChange = {
      ...payload,
      kind,
      reason: applied ? (this.options.adapter ? `adapter:${this.options.adapter.id}` : 'built-in-css-hmr') : 'no-compatible-hot-update-adapter',
    };
    for (const listener of [...this.listeners]) { try { listener(change); } catch { /* observers cannot block runtime changes */ } }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.offWatch();
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending.clear();
    this.listeners.clear();
  }
}

export interface HMRClientOptions {
  applyUpdate?: (change: HMRChange) => boolean | Promise<boolean>;
  reload?: (change: HMRChange) => void;
}

function applyLinkedStylesheetUpdate(change: HMRChange): boolean {
  if (typeof document === 'undefined') return false;
  const files = change.changes.filter(item => item.type !== 'deleted' && item.path.toLowerCase().endsWith('.css')).map(item => item.path.replace(/^\/+/, ''));
  if (!files.length) return false;
  let updated = 0;
  for (const link of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]'))) {
    let url: URL;
    try { url = new URL(link.href, document.baseURI); } catch { continue; }
    const path = url.pathname.replace(/^\/+/, '');
    if (!files.some(file => path === file || path.endsWith('/' + file))) continue;
    const replacement = link.cloneNode() as HTMLLinkElement;
    url.searchParams.set('browser-runtime-hmr', String(change.sequence));
    replacement.href = url.href;
    replacement.onload = () => link.remove();
    replacement.onerror = () => { if (typeof location !== 'undefined') location.reload(); };
    link.after(replacement);
    updated++;
  }
  return updated > 0;
}

/** Browser-side MessagePort client. Failed updates safely fall back to a full reload. */
export function connectHMRClient(port: HMRPort, options: HMRClientOptions = {}): () => void {
  let closed = false;
  const reload = (change: HMRChange) => {
    if (options.reload) options.reload(change);
    else if (typeof location !== 'undefined') location.reload();
  };
  const onMessage = async (event: MessageEvent) => {
    const change = event.data as HMRChange;
    if (closed || change?.protocol !== 'browser-runtime/hmr' || change.version !== 1 || !['update', 'reload'].includes(change.kind)) return;
    if (change.kind === 'reload') { reload(change); return; }
    if (change.reason.startsWith('adapter:')) return;
    let applied = change.reason === 'built-in-css-hmr' ? applyLinkedStylesheetUpdate(change) : false;
    if (!applied) {
      try { applied = !!(await options.applyUpdate?.(change)); } catch { applied = false; }
    }
    if (!applied) reload(change);
  };
  port.addEventListener('message', onMessage);
  port.start?.();
  port.postMessage({ protocol: 'browser-runtime/hmr', version: 1, type: 'ready' });
  return () => { closed = true; port.removeEventListener('message', onMessage); port.close?.(); };
}
