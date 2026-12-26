export interface Entry { kind: 'file' | 'dir'; data: Uint8Array; mtime: number }
export type Snapshot = [string, Entry][];
export interface VirtualFSOptions { maxFiles?: number; maxFileBytes?: number; maxWorkspaceBytes?: number }
const err = (code: string, p: string) => Object.assign(new Error(`${code}: ${p}`), { code });
const entry = (kind: Entry['kind'], data = new Uint8Array()): Entry => ({ kind, data, mtime: Date.now() });

/** In-memory filesystem. Contents are lost on reload unless you store snapshot(). */
export class VirtualFS {
  private map = new Map<string, Entry>([['/', entry('dir')]]);
  private watchers = new Set<(path: string) => void>();
  constructor(private readonly limits: VirtualFSOptions = {}) {}
  /** Watch top-level mutation paths. Recursive remove and restore emit one root event, not one event per descendant. */
  watch(f: (path: string) => void) { this.watchers.add(f); return () => { this.watchers.delete(f); }; }
  private changed(p: string) {
    // A watcher is observational: one faulty subscriber must not break a committed mutation.
    for (const f of [...this.watchers]) { try { f(p); } catch { /* isolate observers */ } }
  }
  static resolve(base: string, p: string): string {
    const out: string[] = [];
    for (const s of (p.startsWith('/') ? p : `${base}/${p}`).split('/')) {
      if (s === '..') out.pop(); else if (s && s !== '.') out.push(s);
    }
    return '/' + out.join('/');
  }
  private norm(p: string) { return VirtualFS.resolve('/', p); }
  private parent(p: string) { return p.slice(0, p.lastIndexOf('/')) || '/'; }
  private under(p: string) { return [...this.map.keys()].filter(k => k !== p && k.startsWith(p === '/' ? '/' : p + '/')); }
  private totals(replacing?: string, bytes = 0) {
    let files = 0, total = 0;
    for (const [path, e] of this.map) if (e.kind === 'file' && path !== replacing) { files++; total += e.data.byteLength; }
    return { files, total };
  }
  exists(p: string) { return this.map.has(this.norm(p)); }
  stat(p: string) {
    const e = this.map.get(this.norm(p));
    if (!e) throw err('ENOENT', p);
    return { kind: e.kind, size: e.data.length, mtime: e.mtime };
  }
  private needDir(p: string) { if (this.stat(p).kind !== 'dir') throw err('ENOTDIR', p); }
  mkdir(p: string, o: { recursive?: boolean } = {}): void {
    const n = this.norm(p), e = this.map.get(n);
    if (e) { if (o.recursive && e.kind === 'dir') return; throw err('EEXIST', p); }
    if (o.recursive) this.mkdir(this.parent(n), o);
    this.needDir(this.parent(n));
    this.map.set(n, entry('dir'));
    this.changed(n);
  }
  writeFile(p: string, data: string | Uint8Array) {
    const n = this.norm(p), bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data.slice();
    this.needDir(this.parent(n));
    if (this.map.get(n)?.kind === 'dir') throw err('EISDIR', p);
    if (bytes.byteLength > (this.limits.maxFileBytes ?? Infinity)) throw err('EFBIG', p);
    const current = this.totals(n);
    if (current.files + 1 > (this.limits.maxFiles ?? Infinity)) throw err('ENOSPC', 'file limit');
    if (current.total + bytes.byteLength > (this.limits.maxWorkspaceBytes ?? Infinity)) throw err('ENOSPC', 'workspace byte limit');
    this.map.set(n, entry('file', bytes));
    this.changed(n);
  }
  readFile(p: string): Uint8Array {
    if (this.stat(p).kind !== 'file') throw err('EISDIR', p);
    return this.map.get(this.norm(p))!.data.slice();
  }
  readText(p: string) { return new TextDecoder().decode(this.readFile(p)); }
  readdir(p: string): string[] {
    this.needDir(p);
    const n = this.norm(p);
    return this.under(n).filter(k => this.parent(k) === n).map(k => k.slice(k.lastIndexOf('/') + 1)).sort();
  }
  rm(p: string, o: { recursive?: boolean } = {}) {
    const n = this.norm(p);
    if (n === '/') throw err('EPERM', p);
    if (this.stat(n).kind === 'dir' && !o.recursive) throw err('EISDIR', p);
    for (const k of [...this.under(n), n]) this.map.delete(k);
    this.changed(n);
  }
  /** Rename never overwrites an existing destination; this deterministic policy is documented. */
  rename(from: string, to: string) {
    const a = this.norm(from), b = this.norm(to), source = this.map.get(a);
    if (!source) throw err('ENOENT', from);
    if (a === '/' || b === '/' || b.startsWith(a + '/')) throw err('EINVAL', to);
    if (this.map.has(b)) throw err('EEXIST', to);
    this.needDir(this.parent(b));
    const moving = [a, ...this.under(a)];
    const entries = moving.map(k => [b + k.slice(a.length), this.map.get(k)!] as const);
    for (const [path] of entries) if (this.map.has(path) && !moving.includes(path)) throw err('EEXIST', path);
    for (const k of moving) this.map.delete(k);
    for (const [path, value] of entries) this.map.set(path, value);
    this.changed(a);
    this.changed(b);
  }
  snapshot(): Snapshot { return [...this.map].map(([k, e]) => [k, { ...e, data: e.data.slice() }]); }
  restore(snapshot: Snapshot) {
    if (!Array.isArray(snapshot) || snapshot.length === 0) throw err('EINVAL', 'invalid snapshot');
    const next = new Map<string, Entry>();
    let bytes = 0, files = 0;
    for (const item of snapshot as unknown[]) {
      if (!Array.isArray(item) || item.length !== 2) throw err('EINVAL', 'invalid snapshot entry');
      const [rawPath, rawEntry] = item as [unknown, unknown];
      if (typeof rawPath !== 'string' || !rawPath.startsWith('/') || this.norm(rawPath) !== rawPath || next.has(rawPath)) throw err('EINVAL', 'invalid snapshot path');
      if (!rawEntry || typeof rawEntry !== 'object') throw err('EINVAL', `invalid entry: ${rawPath}`);
      const e = rawEntry as Entry;
      if (e.kind !== 'file' && e.kind !== 'dir') throw err('EINVAL', `invalid entry kind: ${rawPath}`);
      if (!(e.data instanceof Uint8Array) || !Number.isFinite(e.mtime)) throw err('EINVAL', `invalid entry data: ${rawPath}`);
      if (e.kind === 'dir' && e.data.byteLength !== 0) throw err('EINVAL', `directory has data: ${rawPath}`);
      if (e.kind === 'file') {
        files++; bytes += e.data.byteLength;
        if (e.data.byteLength > (this.limits.maxFileBytes ?? Infinity)) throw err('EFBIG', rawPath);
      }
      if (files > (this.limits.maxFiles ?? Infinity) || bytes > (this.limits.maxWorkspaceBytes ?? Infinity)) throw err('ENOSPC', 'snapshot exceeds filesystem limits');
      next.set(rawPath, { kind: e.kind, data: e.data.slice(), mtime: e.mtime });
    }
    if (next.get('/')?.kind !== 'dir') throw err('EINVAL', 'snapshot root directory missing');
    for (const [path] of next) {
      if (path === '/') continue;
      const parent = next.get(this.parent(path));
      if (!parent || parent.kind !== 'dir') throw err('EINVAL', `missing parent directory: ${path}`);
    }
    // Commit only after the complete snapshot has passed validation.
    this.map = next;
    this.changed('/');
  }
}
