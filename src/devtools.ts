export interface LogEntry { seq: number; at: number; source: string; level: 'debug' | 'log' | 'info' | 'warn' | 'error'; text: string; category?: string; url?: string; line?: number; column?: number; stack?: string; details?: unknown; session?: string }
export interface DiagnosticMetadata { category?: string; url?: string; line?: number; column?: number; stack?: string; details?: unknown; session?: string }

/** Ring buffer of console output, errors, network and terminal lines. */
export class DevLog {
  readonly entries: LogEntry[] = [];
  private subs = new Set<() => void>();
  private sequence = 0;
  private droppedEntries = 0;
  readonly maxEntries: number;
  constructor(options: { maxEntries?: number } = {}) {
    this.maxEntries = Number.isSafeInteger(options.maxEntries) && (options.maxEntries ?? 0) > 0 ? Math.min(50_000, options.maxEntries!) : 5_000;
  }
  add(source: string, level: LogEntry['level'], text: string, at = Date.now(), metadata: DiagnosticMetadata = {}) {
    const entry: LogEntry = { seq: ++this.sequence, at, source: String(source || 'runtime').slice(0,80), level, text: String(text ?? '').slice(0,12_000), ...metadata };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) { const removed=this.entries.length-this.maxEntries; this.entries.splice(0,removed); this.droppedEntries += removed; }
    for (const f of [...this.subs]) { try { f(); } catch { /* observers cannot break logging */ } }
    return entry;
  }
  clear() { this.droppedEntries += this.entries.length; this.entries.length = 0; for (const f of [...this.subs]) { try { f(); } catch { /* subscriber isolation */ } } }
  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  query({ level, source, since = 0, after = 0, limit = 100 }: { level?: string; source?: string; since?: number; after?: number; limit?: number } = {}) {
    const bounded = Math.max(0, Math.min(5_000, Number.isFinite(limit) ? Math.trunc(limit) : 100));
    return bounded === 0 ? [] : this.entries.filter(e => (!level || e.level === level) && (!source || e.source === source) && e.at > since && e.seq > after).slice(-bounded);
  }
  read(query: { level?: string; source?: string; since?: number; after?: number; limit?: number } = {}) {
    const entries=this.query(query), after=Number.isSafeInteger(query.after) && (query.after ?? 0)>0 ? query.after! : 0, oldestSeq=this.entries[0]?.seq ?? null;
    return { entries, nextAfter: entries.at(-1)?.seq ?? after, oldestSeq, latestSeq:this.sequence, totalRetained:this.entries.length, dropped:this.droppedEntries, truncated:after<this.sequence && (oldestSeq===null || after<oldestSeq-1) };
  }
  get stats() { return { oldestSeq:this.entries[0]?.seq ?? null, latestSeq:this.sequence, totalRetained:this.entries.length, dropped:this.droppedEntries }; }
}

export interface PreviewDiagnosticsOptions { session: string; parentOrigin: string; source?: string }

/** Generate an origin- and session-bound browser diagnostics bootstrap. */
export function previewDiagnosticsScript(options: PreviewDiagnosticsOptions): string {
  const session = String(options.session || '');
  if (!/^[a-f0-9-]{16,64}$/i.test(session)) throw new Error('preview diagnostic session is invalid');
  let parentOrigin: string;
  try {
    const parsed = new URL(options.parentOrigin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== options.parentOrigin || parsed.username || parsed.password) throw new Error();
    parentOrigin = parsed.origin;
  } catch { throw new Error('preview diagnostic parentOrigin must be an exact HTTP(S) origin'); }
  const config = JSON.stringify({ session, parentOrigin, source: String(options.source || 'preview').replace(/[^a-z0-9._-]/gi, '').slice(0, 40) || 'preview' });
  const code = [
    '(() => {',
    'const cfg=' + config + '; if(window.__browserRuntimeDiagnostics?.session===cfg.session)return;',
    'const state={session:cfg.session,sequence:0};Object.defineProperty(window,"__browserRuntimeDiagnostics",{value:state});',
    'const redact=v=>String(v??"").replace(/\\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret|client[_-]?secret|authorization)\\s*[:=]\\s*)[^\\s,;]+/gi,"$1[redacted]").replace(/\\bBearer\\s+[A-Za-z0-9._~+\\/-]+=*/gi,"Bearer [redacted]");',
    'const safeUrl=v=>{try{const u=new URL(String(v||location.href),location.href);u.username="";u.password="";for(const k of [...u.searchParams.keys()])if(/token|secret|password|auth|key|code|session/i.test(k))u.searchParams.set(k,"[redacted]");return u.href.slice(0,2048)}catch{return redact(v).slice(0,2048)}};',
    'const describe=(v,d=0)=>{if(v instanceof Error)return{name:v.name,message:redact(v.message).slice(0,2000),stack:redact(v.stack||"").slice(0,8000)};if(typeof v==="string")return redact(v).slice(0,3000);if(v===null||["number","boolean"].includes(typeof v))return v;if(typeof v==="undefined")return"[undefined]";if(d>=3)return"[depth limit]";if(Array.isArray(v))return v.slice(0,20).map(x=>describe(x,d+1));if(typeof v==="object"){const o={};for(const k of Object.keys(v).slice(0,30)){if(/authorization|cookie|password|secret|token|credential/i.test(k)){o[k]="[redacted]";continue}const p=Object.getOwnPropertyDescriptor(v,k);if(p&&"value"in p)o[k]=describe(p.value,d+1)}return o}return redact(v).slice(0,1000)};',
    'const send=(level,category,message,extra={})=>{try{const data={type:"browser-runtime-diagnostic",version:1,session:cfg.session,id:"br-"+(++state.sequence),at:Date.now(),level,category,source:cfg.source,message:redact(message).slice(0,4000),url:safeUrl(location.href),...extra};if(JSON.stringify(data).length>14000){data.stack=typeof data.stack==="string"?data.stack.slice(0,4000):undefined;data.details="[details omitted]";data.message=data.message.slice(0,2000)}parent.postMessage(data,cfg.parentOrigin)}catch{}};',
    'for(const method of ["debug","log","info","warn","error","trace","assert","table"]){const native=console[method];if(typeof native!=="function")continue;try{console[method]=function(...args){try{Reflect.apply(native,console,args)}catch{}if(method==="assert"&&args[0])return;const values=method==="assert"?args.slice(1):args;const level=method==="error"||method==="assert"?"error":method==="warn"?"warn":method==="debug"?"debug":method==="info"?"info":"log";const details=values.slice(0,12).map(describe);const error=values.find(v=>v instanceof Error);send(level,"console",values.map(v=>typeof v==="string"?redact(v):v instanceof Error?redact(v.stack||v.message):JSON.stringify(describe(v))).join(" "),{...(error?.stack?{stack:redact(error.stack).slice(0,8000)}:{}),details})}}catch{}}',
    'addEventListener("error",e=>{const t=e.target;if(t&&t!==window){const url=t.src||t.href||"";send("error","resource","Resource failed to load"+(url?": "+safeUrl(url):""),{url:safeUrl(url||location.href),details:{tag:t.tagName||"unknown"}});return}send("error","exception",e.message||e.error?.message||"Uncaught browser exception",{url:safeUrl(e.filename||location.href),...(Number.isSafeInteger(e.lineno)&&e.lineno>0?{line:e.lineno}:{}),...(Number.isSafeInteger(e.colno)&&e.colno>0?{column:e.colno}:{}),...(e.error?.stack?{stack:redact(e.error.stack).slice(0,8000)}:{})})},true);',
    'addEventListener("unhandledrejection",e=>{const r=describe(e.reason);send("error","unhandled-rejection",typeof r==="string"?r:JSON.stringify(r),{...(r&&typeof r==="object"&&r.stack?{stack:r.stack}:{}),details:r})});',
    'addEventListener("securitypolicyviolation",e=>send("warn","csp","Content Security Policy blocked "+(e.violatedDirective||"a resource"),{url:safeUrl(e.blockedURI||location.href),details:{directive:e.violatedDirective,disposition:e.disposition,sourceFile:safeUrl(e.sourceFile||location.href),line:e.lineNumber}}));',
    'const nf=window.fetch;if(typeof nf==="function")window.fetch=function(input,init){const url=typeof input==="string"||input instanceof URL?String(input):input?.url||"";const method=String(init?.method||input?.method||"GET").toUpperCase();return Reflect.apply(nf,this,arguments).then(r=>{if(r.status>=400)send(r.status>=500?"error":"warn","network",method+" "+safeUrl(url)+" returned HTTP "+r.status,{url:safeUrl(url),details:{method,status:r.status}});return r},e=>{send("error","network",method+" "+safeUrl(url)+" failed: "+(e?.message||e),{url:safeUrl(url),details:{method}});throw e})};',
    'const xm=new WeakMap(),xo=XMLHttpRequest.prototype.open,xs=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.open=function(m,u,...a){xm.set(this,{method:String(m||"GET").toUpperCase(),url:safeUrl(u)});return Reflect.apply(xo,this,[m,u,...a])};XMLHttpRequest.prototype.send=function(...a){const x=this,m=xm.get(x)||{method:"GET",url:location.href};x.addEventListener("loadend",()=>{if(x.status>=400)send(x.status>=500?"error":"warn","network",m.method+" "+m.url+" returned HTTP "+x.status,{url:m.url,details:{method:m.method,status:x.status}})},{once:true});x.addEventListener("error",()=>send("error","network",m.method+" "+m.url+" failed at network layer",{url:m.url,details:{method:m.method}}),{once:true});return Reflect.apply(xs,this,a)};',
    'send("info","lifecycle","Browser diagnostic instrumentation installed");',
    '})();',
  ].join('\n');
  return '<script data-browser-runtime-diagnostics-v1>' + code + '</script>';
}

/** Starter pages wait for an authenticated parent-origin/session handshake. */
export const previewHook = '<script data-browser-runtime-diagnostics>(function(){try{if(window.__browserRuntimeDiagnostics)return;Object.defineProperty(window,"__browserRuntimeDiagnostics",{value:{source:"preview-hook"}});var targetOrigin="",session="",seq=0;function send(level,category,message,extra){if(!targetOrigin||!session)return;try{parent.postMessage({type:"browser-runtime-diagnostic",version:1,session:session,id:"br-"+(++seq),at:Date.now(),level:level,category:category,source:"preview",message:String(message).slice(0,4000),url:location.href,...(extra||{})},targetOrigin)}catch{}}addEventListener("message",function(e){var d=e.data;if(e.source!==parent||e.origin==="null"||d?.type!=="browser-runtime-diagnostics-handshake"||d.version!==1||typeof d.session!=="string"||!/^[a-z0-9._-]{8,128}$/i.test(d.session))return;targetOrigin=e.origin;session=d.session;send("info","lifecycle","Preview diagnostics connected")});for(const method of ["log","info","warn","error","debug"]){const native=console[method];console[method]=function(...args){try{Reflect.apply(native,console,args)}catch{}const level=method==="error"?"error":method==="warn"?"warn":method==="info"?"info":method==="debug"?"debug":"log";send(level,"console",args.map(x=>x instanceof Error?(x.stack||x.message):String(x)).join(" "))}}addEventListener("error",e=>{const t=e.target;if(t&&t!==window){send("error","resource","Resource failed to load",{url:String(t.src||t.href||location.href)});return}send("error","exception",e.message||"Uncaught exception",{url:e.filename||location.href,line:e.lineno,column:e.colno,stack:e.error&&e.error.stack})},true);addEventListener("unhandledrejection",e=>send("error","unhandled-rejection",e.reason&&e.reason.stack||String(e.reason)))}catch{}})();</script>';

export function watchPreview(log: DevLog, host: HTMLElement, options: { origin?: string; session?: string } = {}) {
  const session = options.session || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'br-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
  const handshake = (frame: HTMLIFrameElement) => {
    try {
      const origin = options.origin || new URL(frame.src).origin;
      if (!origin || origin === 'null' || !frame.src || frame.src === 'about:blank') return;
      frame.contentWindow?.postMessage({ type: 'browser-runtime-diagnostics-handshake', version: 1, session }, origin);
    } catch { /* frame may not have a valid preview URL yet */ }
  };
  const frames = new Set(Array.from(host.querySelectorAll('iframe')));
  const onLoad = (event: Event) => { const frame = event.currentTarget; if (frame instanceof HTMLIFrameElement) handshake(frame); };
  const observeFrame = (frame: HTMLIFrameElement) => { if (frames.has(frame)) return; frames.add(frame); frame.addEventListener('load', onLoad); handshake(frame); };
  for (const frame of frames) { frame.addEventListener('load', onLoad); handshake(frame); }
  const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => { for (const frame of Array.from(host.querySelectorAll('iframe'))) observeFrame(frame); }) : undefined;
  observer?.observe(host, { childList: true, subtree: true });
  const on = (event: MessageEvent) => {
    const frame = Array.from(host.querySelectorAll('iframe')).find(candidate => candidate.contentWindow === event.source);
    if (!frame) return;
    let expectedOrigin = options.origin;
    if (!expectedOrigin) { try { expectedOrigin = new URL(frame.src).origin; } catch { return; } }
    if (event.origin !== expectedOrigin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.type !== 'browser-runtime-diagnostic' || data.version !== 1) return;
    if (data.session !== session || typeof data.session !== 'string') return;
    if (!['debug','log','info','warn','error'].includes(data.level) || typeof data.message !== 'string' || data.message.length > 4000) return;
    try { if (JSON.stringify(data).length > 16_000) return; } catch { return; }
    log.add(typeof data.source === 'string' ? data.source : 'preview', data.level, data.message,
      Number.isFinite(data.at) ? data.at : Date.now(), {
        category: typeof data.category === 'string' ? data.category : 'console', url: typeof data.url === 'string' ? data.url : undefined,
        line: Number.isSafeInteger(data.line) ? data.line : undefined, column: Number.isSafeInteger(data.column) ? data.column : undefined,
        stack: typeof data.stack === 'string' ? data.stack.slice(0,8000) : undefined, details: data.details, session: data.session,
      });
  };
  addEventListener('message', on);
  return () => { removeEventListener('message', on); observer?.disconnect(); for (const frame of frames) frame.removeEventListener('load', onLoad); };
}

export function devPanel(host: HTMLElement, log: DevLog, evaluate?: (code: string) => Promise<unknown>) {
  host.innerHTML = '<div class="dt-bar" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:8px;border-bottom:1px solid #2a3c31"><strong class="dt-count" style="margin-right:auto;color:#c9d7ce;font-size:10px">Diagnostics</strong><button data-f="">All</button><button data-f="error">Errors</button><button data-f="warn">Warnings</button><button data-f="clear">Clear</button></div><div class="dt-meta" style="padding:4px 9px;color:#93a69a;font-size:9px"></div><input class="dt-search" placeholder="Filter diagnostics…" aria-label="Filter diagnostics"><div class="dt-list" style="flex:1;min-height:0;overflow:auto;white-space:pre-wrap;font:11px/1.5 ui-monospace,monospace;padding:4px 8px"></div>' + (evaluate ? '<input class="dt-eval" placeholder="Evaluate JavaScript in the page">' : '');
  const list = host.querySelector<HTMLElement>('.dt-list')!;
  const meta = host.querySelector<HTMLElement>('.dt-meta')!;
  const count = host.querySelector<HTMLElement>('.dt-count')!;
  const searchInput = host.querySelector<HTMLInputElement>('.dt-search')!;
  let filter = '', search = '';
  const draw = () => {
    const state = log.stats;
    const rows = log.query({ limit: 500, ...(filter ? { level: filter } : {}) })
      .filter(entry => !search || (entry.text + ' ' + (entry.url || '') + ' ' + (entry.stack || '')).toLowerCase().includes(search));
    count.textContent = 'Diagnostics · ' + state.totalRetained + ' retained';
    meta.textContent = (state.dropped ? state.dropped + ' earlier entries evicted from this bounded session journal. ' : '') +
      (state.oldestSeq ? 'Sequence ' + state.oldestSeq + '–' + state.latestSeq : 'No diagnostic events yet.');
    list.replaceChildren(...rows.map(entry => {
      // Keep the stable .dt-list > div row contract used by the IDE/Playwright
      // integration while presenting expandable source details within each row.
      const row = document.createElement('div');
      row.className = 'dt-entry';
      row.dataset.level = entry.level;
      row.dataset.source = entry.source;
      const where = entry.url ? ' · ' + entry.url + (entry.line ? ':' + entry.line + (entry.column ? ':' + entry.column : '') : '') : '';
      const summary = document.createElement('div');
      summary.className = 'dt-entry-summary';
      summary.textContent = entry.source === 'eval'
        ? '[eval] ' + entry.text
        : '[' + new Date(entry.at).toLocaleTimeString() + '] ' + entry.level.toUpperCase() + ' · ' + entry.source + where + ' · ' + entry.text;
      summary.style.color = entry.level === 'error' ? '#ff7b72' : entry.level === 'warn' ? '#e3b341' : entry.level === 'info' ? '#8db6db' : '#bac9be';
      row.append(summary);
      if (entry.stack || entry.details !== undefined) {
        const detail = document.createElement('details');
        const toggle = document.createElement('summary');
        toggle.textContent = entry.stack ? 'Stack trace and details' : 'Details';
        const body = document.createElement('pre');
        body.style.cssText = 'margin:5px 0 10px 18px;white-space:pre-wrap;overflow-wrap:anywhere;color:#98aa9d;font-size:10px';
        let details = '';
        try { details = entry.details === undefined ? '' : JSON.stringify(entry.details, null, 2); }
        catch { details = '[details unavailable]'; }
        body.textContent = [entry.stack, details].filter(Boolean).join('\n\n');
        detail.append(toggle, body);
        row.append(detail);
      }
      return row;
    }));
    list.scrollTop = list.scrollHeight;
  };
  host.querySelectorAll<HTMLButtonElement>('[data-f]').forEach(button => button.onclick = () => {
    if (button.dataset.f === 'clear') { log.clear(); return; }
    filter = button.dataset.f!;
    draw();
  });
  searchInput.oninput = () => { search = searchInput.value.toLowerCase().slice(0, 200); draw(); };
  const input = host.querySelector<HTMLInputElement>('.dt-eval');
  if (input) input.onkeydown = async event => {
    if (event.key !== 'Enter') return;
    const code = input.value;
    input.value = '';
    try { log.add('eval', 'log', '> ' + code + '\n' + JSON.stringify(await evaluate!(code))); }
    catch (error) { log.add('eval', 'error', String(error)); }
  };
  draw();
  return log.subscribe(draw);
}

export type ToolScalarType = 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object' | 'files';
export type Tool = [description: string, params: Record<string, ToolScalarType>, run: (input: Record<string, unknown>) => unknown | Promise<unknown>];

function toSchemaType(type: ToolScalarType) {
  if (type === 'array') return { type: 'array', items: { type: 'string' } };
  if (type === 'files') return { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, contentBase64: { type: 'string' } }, required: ['path'], oneOf: [{ required: ['content'] }, { required: ['contentBase64'] }], additionalProperties: false } };
  if (type === 'integer') return { type: 'integer' };
  return { type };
}
function validateToolInput(name: string, params: Record<string, ToolScalarType>, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(`${name}: input must be an object`);
  const value = input as Record<string, unknown>;
  const allowed = new Set(Object.keys(params).map(key => key.replace(/\?$/, '')));
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new Error(`${name}: unexpected input property ${key}`);
  for (const [rawKey, type] of Object.entries(params)) {
    const optional = rawKey.endsWith('?'), key = rawKey.replace(/\?$/, ''), v = value[key];
    if (v === undefined) { if (!optional) throw new Error(`${name}: missing required input ${key}`); continue; }
    const valid = type === 'array' ? Array.isArray(v) && v.every(x => typeof x === 'string')
      : type === 'files' ? Array.isArray(v) && v.length > 0 && v.length <= 500 && (() => {
        let totalChars = 0; const paths = new Set<string>();
        return v.every(file => {
          if (!file || typeof file !== 'object' || Array.isArray(file)) return false;
          const item = file as Record<string, unknown>, keys = Object.keys(item);
          if (!keys.every(k => ['path', 'content', 'contentBase64'].includes(k)) || typeof item.path !== 'string' || item.path.length === 0 || item.path.length > 512) return false;
          const path = item.path.replace(/\\/g, '/');
          if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..' || ['node_modules', '.git', '.vivari'].includes(part)) || paths.has(path)) return false;
          paths.add(path);
          const hasText = typeof item.content === 'string' && item.contentBase64 === undefined;
          const hasBytes = typeof item.contentBase64 === 'string' && item.content === undefined;
          if (!hasText && !hasBytes) return false;
          const size = hasText ? (item.content as string).length * 3 : (item.contentBase64 as string).length;
          if (size > 11 * 1024 * 1024) return false;
          totalChars += size;
          return totalChars <= 44 * 1024 * 1024;
        });
      })()
      : type === 'integer' ? Number.isInteger(v)
      : type === 'number' ? typeof v === 'number' && Number.isFinite(v)
      : type === 'object' ? typeof v === 'object' && v !== null && !Array.isArray(v)
      : typeof v === type;
    if (!valid) throw new Error(`${name}: ${key} must be ${type}`);
  }
  return value;
}

/** Tool definitions plus a validating dispatcher, for an LLM agent. Results are untrusted data. */
export function toolset(tools: Record<string, Tool>) {
  return {
    definitions: Object.entries(tools).map(([name, [description, params]]) => ({ name, description, input_schema: {
      type: 'object', properties: Object.fromEntries(Object.entries(params).map(([raw, type]) => [raw.replace(/\?$/, ''), toSchemaType(type)])),
      required: Object.keys(params).filter(k => !k.endsWith('?')).map(k => k.replace(/\?$/, '')), additionalProperties: false,
    } })),
    call: async (name: string, input: unknown = {}): Promise<unknown> => {
      if (!Object.hasOwn(tools, name)) throw new Error('unknown tool: ' + name);
      const [,, run] = tools[name]!;
      return run(validateToolInput(name, tools[name]![1], input));
    },
  };
}

export interface AgentWorkspaceRuntime {
  list(dir?: string): Promise<string[]> | string[];
  listTree?(): Promise<{ files: string[]; directories: string[] }> | { files: string[]; directories: string[] };
  readText(path: string): Promise<string> | string;
  writeFile(path: string, content: string | Uint8Array): Promise<void> | void;
  deleteFile?(path: string): Promise<void> | void;
  deleteDirectory?(path: string, recursive?: boolean): Promise<void> | void;
  createDirectory?(path: string): Promise<void> | void;
  exec(command: string, args?: string[], opts?: { timeoutMs?: number }): { wait(): Promise<unknown> };
  request(port: number, path?: string): Promise<unknown>;
  inspect(): unknown;
  capabilities?: readonly string[];
  onWorkspaceChange?(): Promise<void> | void;
  save?(name?: string): Promise<void>;
}
export function agentTools(rt: AgentWorkspaceRuntime, log: DevLog, extra: Record<string, Tool> = {}) {
  const tools: Record<string, Tool> = {
    list_files: ['List project files (paths are relative to the active workspace)', {}, () => rt.list()],
    workspace_tree: ['Return the workspace file and directory tree when supported.', {}, async () => rt.listTree ? rt.listTree() : { files: await rt.list(), directories: [] }],
    read_file: ['Read a text file', { path: 'string' }, a => rt.readText(String(a.path))],
    read_files: ['Read multiple text files from the active workspace. Limited to 20 files and 1 MiB total.', { paths: 'array' }, async a => {
      const paths = a.paths as string[];
      if (paths.length < 1 || paths.length > 20 || paths.some(path => path.length > 512)) throw new Error('paths must contain 1–20 workspace-relative paths');
      const results: Array<{ path: string; content: string }> = [];
      let totalBytes = 0;
      for (const path of paths) {
        const content = await rt.readText(path);
        totalBytes += new TextEncoder().encode(content).byteLength;
        if (totalBytes > 1024 * 1024) throw new Error('read_files is limited to 1 MiB total');
        results.push({ path, content });
      }
      return { files: results, bytesRead: totalBytes };
    }],
    replace_in_file: ['Replace exact literal text in a workspace file. Does not evaluate or execute file contents.', { path: 'string', search: 'string', replace: 'string', 'max_replacements?': 'integer' }, async a => {
      const path = String(a.path), search = String(a.search), replacement = String(a.replace);
      if (!search || search.length > 20_000 || replacement.length > 20_000) throw new Error('search must be non-empty and both search and replacement must be <=20,000 characters');
      const before = await rt.readText(path);
      const limit = Math.max(1, Math.min(1000, Number.isInteger(a.max_replacements) ? Number(a.max_replacements) : 100));
      let cursor = 0, count = 0, output = '';
      while (count < limit) {
        const index = before.indexOf(search, cursor);
        if (index < 0) break;
        output += before.slice(cursor, index) + replacement;
        cursor = index + search.length;
        count++;
      }
      if (!count) return { path, replacements: 0, changed: false };
      output += before.slice(cursor);
      await rt.writeFile(path, output);
      await rt.onWorkspaceChange?.();
      return { path, replacements: count, changed: true };
    }],
    search_files: ['Search file contents using a literal, case-insensitive text query. Reads at most 80 files and 1 MiB total.', { query: 'string', 'limit?': 'integer' }, async a => {
      const query = String(a.query ?? '').trim();
      if (!query || query.length > 300) throw new Error('query must contain 1–300 characters');
      const limit = Math.max(1, Math.min(100, Number.isInteger(a.limit) ? Number(a.limit) : 20));
      const paths = (await rt.list()).filter(path => !/(^|\/)(node_modules|\.git|\.vivari|dist|build|coverage)(\/|$)/.test(path));
      const matches: Array<{ path: string; lines: Array<{ line: number; text: string }> }> = [];
      let read = 0, inspected = 0;
      for (const path of paths) {
        if (inspected >= 80 || read >= 1024 * 1024 || matches.length >= limit) break;
        if (/\.(?:png|jpe?g|gif|webp|ico|wasm|zip|pdf|woff2?|ttf|mp4|mp3)$/i.test(path)) continue;
        let content: string;
        try { content = await rt.readText(path); } catch { continue; }
        inspected++; read += new TextEncoder().encode(content).byteLength;
        const lines = content.split(/\r?\n/), found: Array<{ line: number; text: string }> = [];
        for (let index = 0; index < lines.length; index++) if (lines[index]!.toLowerCase().includes(query.toLowerCase())) {
          found.push({ line: index + 1, text: lines[index]!.slice(0, 500) });
          if (found.length >= 10) break;
        }
        if (found.length) matches.push({ path, lines: found });
      }
      return { query, matches, filesInspected: inspected, bytesRead: read, truncated: inspected < paths.length && matches.length >= limit };
    }],
    write_file: ['Create or replace a text file. Existing content at the same path is overwritten.', { path: 'string', content: 'string' }, async a => { await rt.writeFile(String(a.path), String(a.content)); await rt.onWorkspaceChange?.(); return { path: String(a.path), written: true }; }],
    upload_files: ['Upload files into the active workspace. Existing files with matching paths are overwritten. Set mode to "replace" only when intentionally replacing all project source files; dependencies and protected directories are preserved.', { files: 'files', 'mode?': 'string' }, async a => {
      const mode = String(a.mode ?? 'merge');
      if (!['merge', 'replace'].includes(mode)) throw new Error('mode must be merge or replace');
      if (mode === 'replace' && !rt.deleteFile) throw new Error('this runtime does not support project replacement');
      const files = a.files as Array<{ path: string; content?: string; contentBase64?: string }>;
      const prepared = files.map(file => ({ path: file.path.replace(/\\/g, '/'), bytes: file.contentBase64 !== undefined
        ? Uint8Array.from(atob(file.contentBase64), c => c.charCodeAt(0))
        : new TextEncoder().encode(file.content ?? '') }));
      const bytesWritten = prepared.reduce((sum, file) => sum + file.bytes.byteLength, 0);
      if (prepared.some(file => file.bytes.byteLength > 8 * 1024 * 1024) || bytesWritten > 32 * 1024 * 1024) throw new Error('upload exceeds the 8 MiB per-file or 32 MiB total limit');
      let removedFiles = 0;
      if (mode === 'replace') {
        const existing = await rt.list();
        if (rt.deleteDirectory && rt.listTree) {
          const tree = await rt.listTree();
          for (let i = 0; i < existing.length; i += 50) await Promise.all(existing.slice(i, i + 50).map(path => rt.deleteFile!(path)));
          const deepestFirst = [...tree.directories].sort((a, b) => b.split('/').length - a.split('/').length);
          for (const path of deepestFirst) {
            try { await rt.deleteDirectory(path, false); }
            catch (error) { if (!['ENOTEMPTY', 'EEXIST', 'EISDIR'].includes((error as { code?: string })?.code ?? '')) throw error; }
          }
        } else {
          for (let i = 0; i < existing.length; i += 50) {
            const batch = existing.slice(i, i + 50);
            await Promise.all(batch.map(path => rt.deleteFile!(path)));
          }
        }
        removedFiles = existing.length;
      }
      for (const file of prepared) await rt.writeFile(file.path, file.bytes);
      await rt.onWorkspaceChange?.();
      return { filesWritten: files.length, bytesWritten, removedFiles, mode };
    }],
    run: ['Run a command and get exitCode, status and output', { command: 'string', 'args?': 'array' }, a => rt.exec(String(a.command), (a.args as string[] | undefined) ?? [], { timeoutMs: 120_000 }).wait()],
    http_request: ['GET a server running in the runtime', { port: 'integer', 'path?': 'string' }, a => rt.request(Number(a.port), a.path as string | undefined)],
    runtime_state: ['Open ports and running processes', {}, () => rt.inspect()],
    workspace_info: ['Summarize workspace files, directories, size and active runtime capabilities.', {}, async () => {
      const tree = rt.listTree ? await rt.listTree() : { files: await rt.list(), directories: [] };
      let bytes = 0, inspected = 0;
      for (const path of tree.files.slice(0, 200)) {
        try { bytes += new TextEncoder().encode(await rt.readText(path)).byteLength; inspected++; } catch { /* binary or unreadable file */ }
      }
      return { files: tree.files.length, directories: tree.directories.length, sampledTextFiles: inspected, sampledBytes: bytes, truncated: tree.files.length > 200, capabilities: rt.capabilities ?? [], runtime: rt.inspect() };
    }],
    runtime_capabilities: ['Return the active runtime capability list. Capabilities describe this adapter, not a blanket Node.js compatibility guarantee.', {}, () => ({ capabilities: rt.capabilities ?? [], state: rt.inspect() })],
    save_workspace: ['Persist the active BrowserRuntime workspace snapshot when persistence is supported.', { 'name?': 'string' }, async a => { if (!rt.save) throw new Error('unsupported-capability: this runtime does not expose workspace snapshots'); await rt.save(typeof a.name === 'string' ? a.name : 'default'); return { saved: true, name: a.name ?? 'default' }; }],
    logs: ['Preview console, browser exceptions, network failures, Vivari process output and terminal lines. Use after as a sequence cursor for incremental reads.', { 'level?': 'string', 'source?': 'string', 'since?': 'number', 'after?': 'number', 'limit?': 'integer' }, a => log.query(a as Parameters<DevLog['query']>[0])],
    diagnostic_feed: ['Read sequenced runtime diagnostics with the next cursor and explicit truncation/eviction metadata.', { 'after?': 'number', 'limit?': 'integer', 'source?': 'string', 'level?': 'string' }, a => log.read(a as Parameters<DevLog['read']>[0])],
  };
  if (rt.deleteFile) tools.delete_file = ['Permanently delete one file from the active workspace. Cannot delete a directory or escape the workspace.', { path: 'string' }, async a => { const path = String(a.path); await rt.deleteFile!(path); await rt.onWorkspaceChange?.(); return { path, deleted: true }; }];
  if (rt.deleteDirectory) tools.delete_directory = ['Delete a directory from the active workspace. Recursive by default; set recursive=false to delete only an empty directory. The workspace root and protected runtime directories cannot be deleted.', { path: 'string', 'recursive?': 'boolean' }, async a => { const path = String(a.path); await rt.deleteDirectory!(path, a.recursive !== false); await rt.onWorkspaceChange?.(); return { path, deleted: true }; }];
  if (rt.createDirectory) tools.create_directory = ['Create a directory, including missing parent directories, inside the active workspace.', { path: 'string' }, async a => { const path = String(a.path); await rt.createDirectory!(path); await rt.onWorkspaceChange?.(); return { path, created: true }; }];
  return toolset({ ...tools, ...extra });
}

export function browserTools(command: (cmd: string, args?: object) => Promise<unknown>) {
  const tool = (description: string, params: Record<string, ToolScalarType>, cmd: string): Tool => [description, params, a => command(cmd, a)];
  return toolset({
    navigate: tool('Open a URL', { url: 'string' }, 'navigate'),
    snapshot: tool('Page URL, title and accessibility tree', {}, 'snapshot'),
    click: tool('Click a Playwright selector, e.g. text=Sign in', { selector: 'string' }, 'click'),
    fill: tool('Type into a field', { selector: 'string', value: 'string' }, 'fill'),
    evaluate: tool('Run a JavaScript expression in the page', { expression: 'string' }, 'evaluate'),
    screenshot: tool('JPEG of the page, base64', {}, 'screenshot'),
    logs: tool('Console, page errors and network', { 'level?': 'string', 'source?': 'string', 'limit?': 'integer' }, 'logs'),
    dialog: tool('Accept or dismiss an open dialog', { accept: 'boolean', 'value?': 'string' }, 'dialog'),
  });
}
