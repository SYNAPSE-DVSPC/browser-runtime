export interface LogEntry { at: number; source: string; level: 'log' | 'warn' | 'error'; text: string }

/** Ring buffer of console output, errors, network and terminal lines. */
export class DevLog {
  readonly entries: LogEntry[] = [];
  private subs = new Set<() => void>();
  add(source: string, level: LogEntry['level'], text: string, at = Date.now()) {
    this.entries.push({ at, source, level, text: text.slice(0, 4000) });
    if (this.entries.length > 1000) this.entries.shift();
    for (const f of [...this.subs]) { try { f(); } catch { /* log subscribers are observational */ } }
  }
  clear() { this.entries.length = 0; for (const f of [...this.subs]) { try { f(); } catch { /* subscriber isolation */ } } }
  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  query({ level, source, since = 0, limit = 100 }: { level?: string; source?: string; since?: number; limit?: number } = {}) {
    const bounded = Math.max(0, Math.min(1000, Number.isFinite(limit) ? Math.trunc(limit) : 100));
    const entries = this.entries.filter(e => (!level || e.level === level) && (!source || e.source === source) && e.at > since);
    return bounded === 0 ? [] : entries.slice(-bounded);
  }
}

/** Put in a preview page's HTML to forward its console and errors to the host. */
export const previewHook = `<script>(() => {
  const text = x => { try { return x instanceof Error ? x.stack : typeof x === 'object' ? JSON.stringify(x) : String(x); } catch { return '[unprintable]'; } };
  const send = (level, a) => parent.postMessage({ rtLog: level, text: a.map(text).join(' ') }, '*');
  for (const k of ['log', 'info', 'warn', 'error']) { const o = console[k]; console[k] = (...a) => { o(...a); send(k, a); }; }
  addEventListener('error', e => send('error', [e.message, e.filename + ':' + e.lineno]));
  addEventListener('unhandledrejection', e => send('error', ['unhandled rejection', e.reason]));
})();</script>`;

export function watchPreview(log: DevLog, host: HTMLElement) {
  const on = (e: MessageEvent) => {
    if (!e.data?.rtLog || !Array.from(host.querySelectorAll('iframe')).some(f => f.contentWindow === e.source)) return;
    log.add('preview', e.data.rtLog === 'error' || e.data.rtLog === 'warn' ? e.data.rtLog : 'log', String(e.data.text));
  };
  addEventListener('message', on);
  return () => removeEventListener('message', on);
}

export function devPanel(host: HTMLElement, log: DevLog, evaluate?: (code: string) => Promise<unknown>) {
  host.innerHTML = '<div class="dt-bar"><button data-f="">All</button><button data-f="error">Errors</button><button data-f="network">Network</button><button data-f="clear">Clear</button></div><div class="dt-list" style="flex:1;min-height:0;overflow:auto;white-space:pre-wrap;font:12px ui-monospace,monospace;padding:4px 8px"></div>' + (evaluate ? '<input class="dt-eval" placeholder="Evaluate JavaScript in the page">' : '');
  const list = host.querySelector<HTMLElement>('.dt-list')!;
  let filter = '';
  const draw = () => {
    const rows = log.query({ limit: 300, ...(filter === 'error' ? { level: 'error' } : filter ? { source: filter } : {}) });
    list.replaceChildren(...rows.map(e => { const d = document.createElement('div'); d.textContent = `[${e.source}] ${e.text}`; d.style.color = e.level === 'error' ? '#ff7b72' : e.level === 'warn' ? '#e3b341' : ''; return d; }));
    list.scrollTop = list.scrollHeight;
  };
  host.querySelectorAll<HTMLButtonElement>('[data-f]').forEach(b => b.onclick = () => { if (b.dataset.f === 'clear') log.clear(); else { filter = b.dataset.f!; draw(); } });
  const input = host.querySelector<HTMLInputElement>('.dt-eval');
  if (input) input.onkeydown = async e => {
    if (e.key !== 'Enter') return;
    const code = input.value; input.value = '';
    try { log.add('eval', 'log', `> ${code}\n${JSON.stringify(await evaluate!(code))}`); } catch (err) { log.add('eval', 'error', String(err)); }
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
    logs: ['Preview console, errors and terminal lines', { 'level?': 'string', 'source?': 'string', 'since?': 'number', 'limit?': 'integer' }, a => log.query(a as Parameters<DevLog['query']>[0])],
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
