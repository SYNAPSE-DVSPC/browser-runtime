import { RuntimeProcess } from './index.js';

/** WASM language runtimes. Feature packages are installed as optional dependencies by default; the host must serve their files from the configured module asset base. */
export const languages: Record<string, { file: string; sample: string; load: string; module?: boolean }> = {
  python: { module: true, file: 'main.py', sample: 'print(sum(range(9)) + 6)\n', load: `const { loadPyodide } = await import(base + 'pyodide/pyodide.mjs');
    const py = await loadPyodide({ indexURL: base + 'pyodide/' });
    py.setStdout({ batched: s => out(s + '\\n') }); py.setStderr({ batched: s => err(s + '\\n') });
    return c => py.runPythonAsync(c);` },
  sqlite: { file: 'main.sql', sample: 'create table t(x); insert into t values (40), (2);\nselect sum(x) as total from t;\n', load: `importScripts(base + 'sql.js/dist/sql-wasm.js');
    const SQL = await initSqlJs({ locateFile: f => base + 'sql.js/dist/' + f }), db = new SQL.Database();
    return c => { for (const r of db.exec(c)) out([r.columns, ...r.values].map(x => x.join('|')).join('\\n') + '\\n'); };` },
  postgres: { file: 'main.sql', sample: 'select 40 + 2 as total;\n', load: `const { PGlite } = await import(base + '@electric-sql/pglite/dist/index.js');
    const db = new PGlite();
    return async c => { for (const r of await db.exec(c)) for (const row of r.rows) out(JSON.stringify(row) + '\\n'); };` },
  lua: { file: 'main.lua', sample: 'print(6 * 7)\n', load: `importScripts(base + 'wasmoon/dist/index.js');
    const lua = await new self.wasmoon.LuaFactory(base + 'wasmoon/dist/glue.wasm').createEngine();
    lua.global.set('print', (...a) => out(a.join('\\t') + '\\n'));
    return c => lua.doString(c);` },
  prolog: { file: 'main.pl', sample: ':- X is 6 * 7, writeln(X).\n', load: `importScripts(base + 'swipl-wasm/dist/swipl/swipl-bundle.js');
    return async c => { const s = await SWIPL({ arguments: ['-q'], print: x => out(x + '\\n'), printErr: x => err(x + '\\n') }); s.FS.writeFile('/main.pl', c); s.prolog.query("consult('/main.pl')").once(); };` },
  ruby: { file: 'main.rb', sample: 'puts (1..8).sum + 6\n', load: `console.log = (...a) => out(a.join(' ') + '\\n'); console.warn = (...a) => err(a.join(' ') + '\\n');
    importScripts(base + '@ruby/wasm-wasi/dist/browser.umd.js');
    const mod = await WebAssembly.compileStreaming(fetch(base + '@ruby/3.4-wasm-wasi/dist/ruby+stdlib.wasm'));
    const { vm } = await self['ruby-wasm-wasi'].DefaultRubyVM(mod);
    return c => vm.eval(c);` },
};

export interface LanguageRuntimeOptions { maxOutputChars?: number; maxExecutionTimeoutMs?: number }
/** State persists between runs until the worker is killed. Runtime disposal is terminal. */
export class LanguageRuntime {
  readonly capabilities: readonly string[];
  private worker?: Worker;
  private workerUrl?: string;
  private current?: RuntimeProcess;
  private nextId = 1;
  private disposed = false;
  constructor(readonly language: string, private modules = '/node_modules/', private options: LanguageRuntimeOptions = {}) {
    for (const key of ['maxOutputChars', 'maxExecutionTimeoutMs'] as const) {
      const value = options[key];
      const countLimit = key === 'maxOutputChars';
      if (value !== undefined && (!Number.isFinite(value) || value <= 0 || (countLimit && !Number.isSafeInteger(value)))) throw new RangeError(`${key} must be a positive ${countLimit ? 'integer' : 'finite number'}`);
    }
    if (!Object.hasOwn(languages, language)) throw new Error('unsupported-capability: language ' + language);
    this.capabilities = ['wasm-script-execution', `language:${language}`, 'bounded-output', 'execution-timeout'];
  }
  private start() {
    const source = `const base = ${JSON.stringify(new URL(this.modules, location.href).href)}; let ready;
      const out = s => postMessage(['stdout', String(s)]), err = s => postMessage(['stderr', String(s)]);
      async function load() { ${languages[this.language]!.load} }
      async function getRunner() { if (!ready) ready = load().catch(e => { ready = undefined; throw e; }); return ready; }
      onmessage = async ({ data }) => {
        try { const run = await getRunner(); await run(data); postMessage(['exit', 0]); }
        catch (e) { const message = String(e?.message ?? e); err(message + '\\n'); postMessage([ready ? 'exit' : 'init-error', 1, message]); }
      };`;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    this.workerUrl = url;
    try { return new Worker(url, { type: languages[this.language]!.module ? 'module' : 'classic' }); }
    catch (error) { URL.revokeObjectURL(url); this.workerUrl = undefined; throw error; }
  }
  run(code: string, { timeoutMs = 60_000 } = {}): RuntimeProcess {
    const maxTimeout = this.options.maxExecutionTimeoutMs ?? 300_000;
    timeoutMs = Math.max(1, Math.min(Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60_000, maxTimeout));
    const p = new RuntimeProcess(`${this.language}${this.nextId++}`, this.language);
    if (this.disposed) { p.fail('runtime-error', 'language runtime disposed'); return p; }
    if (this.current?.status === 'running') { p.fail('resource-limit', 'a run is already active'); return p; }
    this.current = p;
    let w: Worker;
    try { w = this.worker ??= this.start(); } catch (error) { p.fail('runtime-error', `failed to start ${this.language} worker: ${String(error)}`); return p; }
    const stop = () => { w.onmessage = null; w.onerror = null; w.terminate(); if (this.worker === w) this.worker = undefined; if (this.workerUrl) URL.revokeObjectURL(this.workerUrl); this.workerUrl = undefined; };
    let chars = 0;
    const timer = setTimeout(() => { p.errors.push({ code: 'timeout', message: `exceeded ${timeoutMs} ms` }); p.kill('timeout'); }, timeoutMs);
    p.onKill = stop;
    void p.wait().then(() => { clearTimeout(timer); if (this.current === p) this.current = undefined; });
    w.onmessage = ({ data: [type, value, detail] }) => {
      if (p.status !== 'running') return;
      if (type === 'exit') p.settle(value === 0 ? 'completed' : 'failed', value);
      else if (type === 'init-error') { p.fail('runtime-error', `failed to initialize ${this.language}: ${detail ?? value}`); stop(); }
      else if (type === 'stdout' || type === 'stderr') {
        chars += String(value).length;
        if (chars > (this.options.maxOutputChars ?? 1_000_000)) { p.fail('resource-limit', 'output limit exceeded'); stop(); }
        else (type === 'stdout' ? p.stdout : p.stderr).push(String(value));
      }
    };
    w.onerror = e => { if (p.status === 'running') p.fail('runtime-error', e.message); stop(); };
    try { w.postMessage(code); } catch (e) { p.fail('runtime-error', String(e)); stop(); }
    return p;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.current?.kill();
    if (this.worker) { this.worker.onmessage = null; this.worker.onerror = null; this.worker.terminate(); }
    this.worker = undefined;
    if (this.workerUrl) URL.revokeObjectURL(this.workerUrl); this.workerUrl = undefined;
  }
}
