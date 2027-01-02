export interface Job { entry: string; args: string[]; cwd: string; env: Record<string, string>; files: Record<string, Uint8Array>; dirs: string[]; compiled: Record<string, string> }
export type EngineEvent =
  | { type: 'stdout' | 'stderr'; data: string }
  | { type: 'write'; path: string; data: Uint8Array }
  | { type: 'exit'; code: number }
  | { type: 'mkdir'; path: string }
  | { type: 'listen'; port: number }
  | { type: 'close'; port: number }
  | { type: 'response'; id: number; status: number; headers: Record<string, string>; body: string };
export interface ExecutionEngine {
  readonly name: string;
  readonly capabilities: readonly string[];
  spawn(job: Job, emit: (e: EngineEvent) => void): { kill(): void; send(m: unknown): void };
}
export interface WorkerHandle { post(m: unknown): void; onMessage(f: (m: EngineEvent) => void): void; onError(f: (message: string) => void): void; terminate(): void }
export type WorkerFactory = (mainSource: string) => WorkerHandle;

/** Runs inside the worker. Stringified at spawn time, so it must stay self-contained. */
function workerMain(port: any): void {
  let serve: any;
  port.on((job: any) => {
    if (job.type === 'request') return serve(job);
    const { files } = job, dirs = new Set<string>(job.dirs), EXIT = Symbol('exit');
    const realST = setTimeout, realCT = clearTimeout, realSI = setInterval;
    const timers = new Set<any>();
    let pendingIO = 0;
    let done = false;
    const write = (type: string, data: string) => { if (!done) port.post({ type, data }); };
    const finish = (code: number) => { if (!done) { done = true; port.post({ type: 'exit', code }); } };
    const fail = (e: any) => { if (e !== EXIT) { write('stderr', (e?.stack ?? String(e)) + '\n'); finish(1); } };
    const check = () => realST(() => { if (!timers.size && pendingIO === 0) finish(proc.exitCode ?? 0); }, 10);
    const trackAsync = (value: any) => {
      if (!value || typeof value.then !== 'function') return value;
      pendingIO++;
      let settled = false;
      const release = () => { if (settled) return; settled = true; pendingIO--; check(); };
      return Promise.resolve(value).then((result: any) => { release(); return result; }, (error: any) => { release(); throw error; });
    };
    const wrapAsyncMethods = (target: any, methods: string[]) => {
      for (const method of methods) { const original = target?.[method]; if (typeof original !== 'function') continue;
        try { target[method] = function (...args: any[]) { return trackAsync(Reflect.apply(original, this, args)); }; } catch { /* non-writable platform API */ }
      }
    };
    const show = (x: any) => { if (typeof x === 'string') return x; if (x instanceof Error) return x.stack; try { return JSON.stringify(x) ?? String(x); } catch { return String(x); } };
    const line = (type: string) => (...a: any[]) => write(type, a.map(show).join(' ') + '\n');
    const con = { log: line('stdout'), info: line('stdout'), debug: line('stdout'), warn: line('stderr'), error: line('stderr') };
    const st = (fn: any, ms?: number, ...a: any[]) => { const id = realST(() => { timers.delete(id); try { fn(...a); } catch (e) { fail(e); } check(); }, ms); timers.add(id); return id; };
    const si = (fn: any, ms?: number, ...a: any[]) => { const id = realSI(() => { try { fn(...a); } catch (e) { fail(e); } }, ms); timers.add(id); return id; };
    const ct = (id: any) => { timers.delete(id); realCT(id); check(); };
    const norm = (base: string, p: string) => { const out: string[] = []; for (const s of (p.startsWith('/') ? p : base + '/' + p).split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return '/' + out.join('/'); };
    const proc: any = {
      argv: ['node', job.entry, ...job.args], env: { ...job.env }, nextTick: (f: any, ...a: any[]) => queueMicrotask(() => f(...a)), exitCode: undefined, cwd: () => job.cwd,
      exit: (c?: number) => { finish(c ?? proc.exitCode ?? 0); throw EXIT; },
      stdout: { write: (s: string) => write('stdout', String(s)) }, stderr: { write: (s: string) => write('stderr', String(s)) },
    };
    const abs = (p: string) => norm(job.cwd, p);
    const pathNormalize = (value: string) => {
      const absolute = value.startsWith('/');
      const parts: string[] = [];
      for (const part of value.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
          if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
          else if (!absolute) parts.push('..');
        } else parts.push(part);
      }
      const joined = parts.join('/');
      return absolute ? '/' + joined : joined || '.';
    };
    const pathJoin = (...parts: string[]) => pathNormalize(parts.join('/'));
    const pathResolve = (...parts: string[]) => {
      let value = job.cwd;
      for (const part of parts) value = part.startsWith('/') ? part : value + '/' + part;
      return norm('/', value);
    };
    const pathDirname = (value: string) => {
      const input = String(value);
      if (!input) return '.';
      const trimmed = input.replace(/\/+$/, '');
      if (!trimmed) return input.startsWith('/') ? '/' : '.';
      const index = trimmed.lastIndexOf('/');
      if (index < 0) return '.';
      if (index === 0) return '/';
      return trimmed.slice(0, index);
    };
    const asBytes = (value: any): Uint8Array => {
      if (typeof value === 'string') return new TextEncoder().encode(value);
      if (value instanceof Uint8Array) return value.slice();
      if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
      if (ArrayBuffer.isView(value)) {
        const buffer = value.buffer as ArrayBuffer;
        return new Uint8Array(buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
      }
      throw new TypeError('writeFileSync data must be a string, Buffer, or typed array');
    };
    const confined = (p: string) => {
      const path = abs(p);
      if (path !== '/workspace' && !path.startsWith('/workspace/')) throw Object.assign(new Error(`filesystem path escapes workspace: ${p}`), { code: 'EPERM' });
      return path;
    };
    const missing = (p: string) => Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' });
    const servers: any = {};
    const text = (c: any) => typeof c === 'string' ? c : new TextDecoder().decode(c);
    const requestChunk = (bytes: Uint8Array) => {
      const chunk = bytes.slice();
      Object.defineProperty(chunk, 'toString', { configurable: true, value: (encoding = 'utf-8') => {
        const normalized = String(encoding).toLowerCase();
        if (normalized === 'hex') return Array.from(chunk, byte => byte.toString(16).padStart(2, '0')).join('');
        if (normalized === 'base64' && typeof btoa === 'function') { let binary=''; for (const byte of chunk) binary+=String.fromCharCode(byte); return btoa(binary); }
        const label = normalized === 'utf8' ? 'utf-8' : normalized === 'latin1' || normalized === 'binary' ? 'iso-8859-1' : normalized === 'ascii' ? 'windows-1252' : normalized;
        return new TextDecoder(label).decode(chunk);
      }});
      return chunk;
    };
    serve = (m: any) => {
      const headers: any = {};
      let body = '', sent = false;
      const res: any = {
        statusCode: 200,
        setHeader: (k: string, v: any) => { headers[k.toLowerCase()] = String(v); },
        writeHead: (s: number, h: any = {}) => { res.statusCode = s; for (const k in h) res.setHeader(k, h[k]); return res; },
        write: (c: any) => { body += text(c); },
        end: (c: any = '') => { if (!sent) { sent = true; port.post({ type: 'response', id: m.id, status: res.statusCode, headers, body: body + text(c) }); } },
      };
      const requestHeaders: any = {};
      for (const [name, value] of Object.entries(m.headers ?? {})) requestHeaders[name.toLowerCase()] = String(value);
      const rawBody = m.body;
      const toBodyBytes = (value: any): Uint8Array => value instanceof Uint8Array ? value.slice()
        : value instanceof ArrayBuffer ? new Uint8Array(value.slice(0))
        : typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array();
      const bodyChunks: Uint8Array[] = Array.isArray(rawBody)
        ? rawBody.map(toBodyBytes).filter((chunk: Uint8Array) => chunk.byteLength > 0)
        : (() => { const bytes = toBodyBytes(rawBody); return bytes.byteLength ? [bytes] : []; })();
      const dataListeners: any[] = [], endListeners: any[] = [];
      let encoding: string | undefined;
      const makeRequestChunk = (bytes: Uint8Array, decoder?: TextDecoder) => {
        if (decoder) return decoder.decode(bytes, { stream: true });
        const BufferCtor = (globalThis as any).Buffer;
        return BufferCtor?.from ? BufferCtor.from(bytes) : requestChunk(bytes);
      };
      const req: any = {
        method: m.method ?? 'GET', url: m.url ?? '/', headers: requestHeaders, body: rawBody,
        on(event: string, listener: any) {
          if (event === 'data') dataListeners.push(listener);
          else if (event === 'end') endListeners.push(listener);
          return req;
        },
        once(event: string, listener: any) {
          const listeners = event === 'data' ? dataListeners : event === 'end' ? endListeners : null;
          if (listeners) {
            const wrapper = (...args: any[]) => {
              const index = listeners.indexOf(wrapper);
              if (index >= 0) listeners.splice(index, 1);
              listener(...args);
            };
            listeners.push(wrapper);
          }
          return req;
        },
        setEncoding(value: string) { encoding = value; return req; },
        [Symbol.asyncIterator]() {
          let index = 0;
          const decoder = encoding ? new TextDecoder(encoding) : undefined;
          let flushed = false;
          return {
            async next() {
              if (index < bodyChunks.length) return { done: false, value: makeRequestChunk(bodyChunks[index++]!, decoder) };
              if (decoder && !flushed) {
                flushed = true;
                const tail = decoder.decode();
                if (tail) return { done: false, value: tail };
              }
              return { done: true, value: undefined };
            },
            async return() { index = bodyChunks.length; flushed = true; return { done: true, value: undefined }; },
            [Symbol.asyncIterator]() { return this; },
          };
        },
      };
      try {
        const handler = servers[m.port];
        const result = handler?.(req, res);
        result?.catch?.(fail);
        queueMicrotask(() => {
          const decoder = encoding ? new TextDecoder(encoding) : undefined;
          for (const bytes of bodyChunks) {
            const chunk = makeRequestChunk(bytes, decoder);
            for (const listener of [...dataListeners]) { try { listener(chunk); } catch (error) { fail(error); } }
          }
          if (decoder) {
            const tail = decoder.decode();
            if (tail) for (const listener of [...dataListeners]) { try { listener(tail); } catch (error) { fail(error); } }
          }
          for (const listener of [...endListeners]) { try { listener(); } catch (error) { fail(error); } }
        });
      } catch (error) { fail(error); }
    };
    const bundle = (entry: string) => {
      const mods = new Map<string, string>();
      const visit = (file: string) => {
        if (mods.has(file)) return;
        mods.set(file, '');
        const src = source(file), deps: any = {};
        for (const m of src.matchAll(/\brequire\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
          const found = resolve(dirOf(file), m[2]!);
          if (found) { deps[m[2]!] = found; visit(found); }
        }
        mods.set(file, `${JSON.stringify(file)}:[function(module,exports,require){${file.endsWith('.json') ? 'module.exports=' : ''}${src}\n},${JSON.stringify(deps)}]`);
      };
      const start = probe(norm(job.cwd, entry));
      if (!start) throw new Error('bundle: cannot find ' + entry);
      visit(start);
      return `(()=>{var process={env:{NODE_ENV:"development"}},global=globalThis,M={${[...mods.values()].join(',')}},C={};function r(f){if(C[f])return C[f].exports;if(!M[f])throw Error("module not bundled");var m=C[f]={exports:{}};M[f][0](m,m.exports,function(i){return r(M[f][1][i])});return m.exports}r(${JSON.stringify(start)})})()`;
    };
    const builtins: any = {
      crypto: {
        randomUUID: () => globalThis.crypto.randomUUID(),
        randomBytes: (n: number) => { const a = globalThis.crypto.getRandomValues(new Uint8Array(n)); return (globalThis as any).Buffer?.from(a) ?? a; },
        createHash: (alg: string) => { const f = fromPackage(job.cwd, 'sha.js'); if (!f) throw new Error('unsupported-capability: createHash needs "npm install sha.js buffer"'); return load(f)(alg.toLowerCase()); },
      },
      bundler: { bundle },
      http: {
        createServer: (handler: any) => {
          let bound: number | undefined;
          const server = {
            listen: (n: number, cb?: any) => { bound = n; servers[n] = handler; timers.add(server); port.post({ type: 'listen', port: n }); if (cb) st(cb, 0); return server; },
            close: () => { if (bound === undefined) return; delete servers[bound]; timers.delete(server); port.post({ type: 'close', port: bound }); check(); },
          };
          return server;
        },
      },
      fs: {
        readdirSync: (p: string) => {
          const a = confined(p); if (!dirs.has(a)) throw missing(p);
          const pre = a === '/' ? '/' : a + '/';
          return [...Object.keys(files), ...dirs].filter(k => k !== a && k.startsWith(pre) && !k.slice(pre.length).includes('/')).map(k => k.slice(pre.length)).sort();
        },
        mkdirSync: (p: string, o?: any) => {
          const a = confined(p), parent = a.slice(0, a.lastIndexOf('/')) || '/';
          if (dirs.has(a) && o?.recursive) return;
          if (dirs.has(a) || a in files) throw new Error('EEXIST: ' + p);
          if (!dirs.has(parent)) { if (!o?.recursive) throw missing(p); builtins.fs.mkdirSync(parent, o); }
          dirs.add(a); if (!done) port.post({ type: 'mkdir', path: a });
        },
        existsSync: (p: string) => { const a = abs(p); return (a === '/workspace' || a.startsWith('/workspace/')) && (a in files || dirs.has(a)); },
        readFileSync: (p: string, enc?: any) => { const d = files[confined(p)]; if (!d) throw missing(p); return enc ? new TextDecoder().decode(d) : d.slice(); },
        writeFileSync: (p: string, data: any) => {
          const a = confined(p);
          if (!dirs.has(a.slice(0, a.lastIndexOf('/')) || '/') || dirs.has(a)) throw missing(p);
          const bytes = asBytes(data);
          files[a] = bytes;
          delete job.compiled[a];
          if (!done) port.post({ type: 'write', path: a, data: bytes });
        },
      },
      path: { join: pathJoin, resolve: pathResolve, dirname: pathDirname, sep: '/', delimiter: ':' },
    };
    const fs = builtins.fs;
    builtins['fs/promises'] = fs.promises = {
      readFile: async (p: string, o?: any) => fs.readFileSync(p, o), writeFile: async (p: string, d: any) => fs.writeFileSync(p, d),
      readdir: async (p: string) => fs.readdirSync(p), mkdir: async (p: string, o?: any) => fs.mkdirSync(p, o),
    };
    const cache: any = {};
    const load = (file: string): any => {
      if (cache[file]) return cache[file].exports;
      const module = (cache[file] = { exports: {} as any });
      const src = source(file), dir = dirOf(file);
      if (file.endsWith('.json')) module.exports = JSON.parse(src);
      else new Function('exports', 'require', 'module', '__filename', '__dirname', 'process', 'console', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', src)
        (module.exports, req(dir), module, file, dir, proc, con, st, si, ct, ct);
      return module.exports;
    };
    const probe = (b: string) => [b, ...['.js', '.json', '.cjs', '.mjs', '.ts', '.tsx', '.jsx'].map(x => b + x), b.replace(/\.js$/, '.ts'), b.replace(/\.js$/, '.tsx'), b + '/index.js', b + '/index.ts', b + '/index.tsx'].find(c => c in files);
    const resolve = (dir: string, id: string) => /^[./]/.test(id) ? probe(norm(dir, id)) : fromPackage(dir, id === 'stream' ? 'stream-browserify' : id === 'querystring' ? 'querystring-es3' : id);
    const dirOf = (f: string) => f.slice(0, f.lastIndexOf('/')) || '/';
    const source = (f: string): string => (job.compiled[f] ?? text(files[f])).replace(/^#!.*/, '');
    const pick = (x: any): string | undefined => typeof x === 'string' ? x : Array.isArray(x) ? x.map(pick).find(Boolean) : x ? pick(x[Object.keys(x).find(k => ['require', 'browser', 'default'].includes(k))!]) ?? (x.import ? pick(x.import) : undefined) : undefined;
    const fromPackage = (from: string, id: string) => {
      const parts = id.split('/'), size = id.startsWith('@') ? 2 : 1;
      const name = parts.slice(0, size).join('/'), rest = parts.slice(size).join('/');
      for (let d = from; ; d = d.slice(0, d.lastIndexOf('/'))) {
        const root = norm(d || '/', 'node_modules/' + name);
        if (dirs.has(root)) {
          const meta = files[root + '/package.json'] ? JSON.parse(text(files[root + '/package.json'])) : {};
          const ex = meta.exports;
          if (!ex) return probe(norm(root, rest || meta.main || 'index.js')) ?? probe(norm(root, 'index.js'));
          const map = typeof ex === 'string' || !Object.keys(ex)[0]?.startsWith('.') ? { '.': ex } : ex;
          const target = pick(map[rest ? './' + rest : '.']);
          return target ? probe(norm(root, target)) : undefined;
        }
        if (!d) return undefined;
      }
    };
    const req = (dir: string) => (id: string) => {
      const name = id.replace(/^node:/, '');
      if (name === 'express') throw Object.assign(new Error('unsupported-capability: Express 4 and 5 are not supported by the default Browser Runtime engine; use VivariRuntime with its VM shell and process-spawn capabilities.'), { code: 'ERR_UNSUPPORTED_CAPABILITY' });
      if (Object.hasOwn(builtins, name)) return builtins[name];
      const found = resolve(dir, name);
      if (!found) throw new Error(`unsupported-capability: cannot resolve module '${id}'`);
      return load(found);
    };
    (globalThis as any).addEventListener?.('unhandledrejection', (e: any) => { e.preventDefault(); fail(e.reason); });
    try {
      const g = globalThis as any;
      g.global ??= g;
      wrapAsyncMethods(g.crypto?.subtle, ['decrypt','deriveBits','deriveKey','digest','encrypt','exportKey','generateKey','importKey','sign','unwrapKey','wrapKey']);
      wrapAsyncMethods(g.WebAssembly, ['compile','compileStreaming','instantiate','instantiateStreaming']);
      const b = fromPackage(job.cwd, 'buffer');
      if (b) g.Buffer ??= load(b).Buffer;
      const nativeFetch = g.fetch;
      if (typeof nativeFetch === 'function') {
        g.fetch = (...args: any[]) => {
          pendingIO++;
          let settled = false;
          const release = () => {
            if (settled) return;
            settled = true;
            pendingIO--;
            check();
          };
          try {
            return Promise.resolve(nativeFetch.apply(g, args)).then(response => {
              release();
              return response;
            }, error => {
              release();
              throw error;
            });
          } catch (error) {
            release();
            throw error;
          }
        };
      }
      const responsePrototype = g.Response?.prototype;
      for (const method of ['arrayBuffer', 'blob', 'formData', 'json', 'text']) {
        const original = responsePrototype?.[method];
        if (typeof original !== 'function') continue;
        responsePrototype[method] = function (...args: any[]) {
          pendingIO++;
          let settled = false;
          const release = () => {
            if (settled) return;
            settled = true;
            pendingIO--;
            check();
          };
          try { return Promise.resolve(original.apply(this, args)).then((value: any) => { release(); return value; }, (error: any) => { release(); throw error; }); }
          catch (error) { release(); throw error; }
        };
      }
      const streamPrototype = g.ReadableStream?.prototype;
      const nativeGetReader = streamPrototype?.getReader;
      if (typeof nativeGetReader === 'function') {
        streamPrototype.getReader = function (...args: any[]) {
          const reader = nativeGetReader.apply(this, args);
          pendingIO++;
          let settled = false;
          const release = () => {
            if (settled) return;
            settled = true;
            pendingIO--;
            check();
          };
          Promise.resolve(reader.closed).then(release, release);
          return new Proxy(reader, {
            get(target, property) {
              if (property === 'read') return (...readArgs: any[]) => Promise.resolve(target.read(...readArgs)).then((result: any) => { if (result.done) release(); return result; }, (error: any) => { release(); throw error; });
              if (property === 'cancel') return (...cancelArgs: any[]) => Promise.resolve(target.cancel(...cancelArgs)).finally(release);
              const value = Reflect.get(target, property, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        };
      }
      const nativeAsyncIterator = streamPrototype?.[Symbol.asyncIterator];
      if (typeof nativeAsyncIterator === 'function') {
        streamPrototype[Symbol.asyncIterator] = function (...args: any[]) {
          const iterator = nativeAsyncIterator.apply(this, args);
          pendingIO++;
          let settled = false;
          const release = () => {
            if (settled) return;
            settled = true;
            pendingIO--;
            check();
          };
          return new Proxy(iterator, {
            get(target, property) {
              if (property === 'next') return (...nextArgs: any[]) => Promise.resolve(target.next(...nextArgs)).then((result: any) => { if (result.done) release(); return result; }, (error: any) => { release(); throw error; });
              if (property === 'return' || property === 'throw') {
                const method = target[property];
                if (typeof method === 'function') return (...methodArgs: any[]) => Promise.resolve(method.apply(target, methodArgs)).finally(release);
              }
              const value = Reflect.get(target, property, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        };
      }
      load(job.entry);
      check();
    } catch (e) { fail(e); }
  });
}

export const browserWorker: WorkerFactory = main => {
  // Keep engine events on a private MessageChannel. Guest code can call the Worker's
  // global postMessage(), but those messages are deliberately not interpreted as
  // engine events by the host.
  const url = URL.createObjectURL(new Blob([`self.onmessage = e => {
    const port = e.ports[0]; if (!port) return; port.start();
    (${main})({ post: m => port.postMessage(m), on: f => { port.onmessage = e => f(e.data); port.start(); } });
  };`], { type: 'text/javascript' }));
  let w: Worker | undefined, channel: MessageChannel | undefined;
  try {
    w = new Worker(url);
    channel = new MessageChannel();
    w.postMessage({ type: 'runtime-connect' }, [channel.port2]);
  } catch (error) {
    channel?.port1.close(); channel?.port2.close(); w?.terminate(); URL.revokeObjectURL(url);
    throw error;
  }
  const worker = w, ports = channel;
  return {
    post: m => ports.port1.postMessage(m),
    onMessage: f => { ports.port1.onmessage = e => f(e.data); ports.port1.start(); },
    onError: f => { worker.onerror = e => f(e.message); },
    terminate: () => { ports.port1.close(); ports.port2.close(); worker.terminate(); URL.revokeObjectURL(url); },
  };
};

export class WorkerJsEngine implements ExecutionEngine {
  readonly name = 'worker-js';
  readonly capabilities = ['commonjs', 'timers', 'fs-sync-subset', 'path-subset'] as const;
  constructor(private factory: WorkerFactory = browserWorker) {}
  spawn(job: Job, emit: (e: EngineEvent) => void) {
    const w = this.factory(workerMain.toString());
    let live = true;
    const kill = () => { if (live) { live = false; w.terminate(); } };
    w.onMessage(m => { if (!live) return; if (m.type === 'exit') kill(); emit(m); });
    w.onError(message => { if (!live) return; kill(); emit({ type: 'stderr', data: message + '\n' }); emit({ type: 'exit', code: 1 }); });
    w.post(job);
    return { kill, send: (m: unknown) => { if (live) w.post(m); } };
  }
}
