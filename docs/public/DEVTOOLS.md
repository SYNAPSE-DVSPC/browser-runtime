# Dev tools
## People
- IDE: **DevTools** in the terminal header shows preview console, errors and terminal lines.
- Remote browser: **DevTools** shows console, page errors, network and a JavaScript console.

## AI agents
`definitions` are tool schemas (name, description, input_schema); `call(name, input)` runs them.
- IDE page, `window.agent`: list_files, read_file, write_file, run, http_request, runtime_state, logs, editor_problems, python_request.
- `remoteBrowser(...).tools`: navigate, snapshot, click, fill, evaluate, screenshot, logs, dialog. Acts on the session the person sees.
- Node: `const a = await connectAgent(url, token)` (`browser-runtime/agent-client`), then `a.command('snapshot')`. Separate session.

Your own app: `agentTools(vivariRuntime, new DevLog())` and `watchPreview(log, element)`. For a starter HTML document hosted by a known parent, insert `previewHookForParent("https://your-exact-parent-origin.example")`; do not use the inert `previewHook` compatibility default expecting it to relay.

## Preview diagnostics

Browser Runtime instruments its isolated HTML preview before application scripts run. Vivari's preview Service Worker injects the same diagnostic bootstrap into HTML responses, including imported projects; `scripts/setup-vivari.sh` applies the patch to the Vivari Service Worker produced by the pinned Vivari package. A starter `previewHook` is also available for hosts without a preview Service Worker.

Captured browser signals include console debug/log/info/warn/error, uncaught exceptions, unhandled promise rejections, failed resources, CSP violations and fetch/XHR failures. Browser entries retain a timestamp, source/category, URL and line/column/stack where the browser exposes them. The Vivari adapter separately reports VM lifecycle, preview attach/detach, server-ready/port events, process start/exit status and bounded process output.

Preview messages use an exact-origin parent handshake, the expected iframe source and a per-preview session ID. The protocol does not use wildcard `postMessage`, captures no request bodies or headers, and applies best-effort credential redaction. The DevLog is bounded and sequenced: use `diagnostic_feed` with `after` to read incrementally; the result reports its next cursor, retained range, evictions and truncation. The older `logs` tool remains supported.

Strict Content Security Policy can block inline instrumentation. Cross-origin child frames and browser-internal diagnostics unavailable to page JavaScript are not covered. This is page-level observability, not an interactive debugger/profiler or a security sandbox. Browser automation remains a separate optional test/verification layer.

## Safety
Logs and page content are untrusted input to an agent (prompt injection). `evaluate` runs code in the active page. Redaction is best-effort; applications must not print credentials or private customer data.

## Upload project files

The IDE has **Upload files** and **Import folder** actions. A selected project folder or `.zip` archive is safely expanded into the active `/apps/<project>` workspace. Upload files uses `mode: 'merge'`: matching relative paths are overwritten and unrelated files remain. Folder and ZIP imports ask whether to use `mode: 'replace'`, which clears current project source files and empty directories before import while preserving `node_modules`, `.git`, and `.vivari`. The Explorer renders nested folders and file-type icons, supports create/delete file and folder controls, and has resizable Explorer/editor/terminal/preview panes. The local IDE upload API applies limits of 500 files, 8 MiB per file and 32 MiB expanded total.

The local IDE server exposes a loopback-only bridge (the API accepts at most 500 files, 8 MiB per file and 32 MiB total; project ZIPs are expanded with traversal, symlink and decompression-ratio checks):

- `GET /api/upload/config` returns a short-lived server-instance token for the running IDE page.
- `POST /api/upload` accepts JSON `{ "project": "react", "mode": "merge", "files": [{ "path": "src/App.jsx", "data": "<base64>" }] }`. `mode` may be `merge` (default) or `replace`. It waits for the matching active IDE runtime to write the files and returns the number of files/bytes written.
- `GET /api/upload/next?project=react` and `POST /api/upload/complete` are internal bridge routes used by the IDE page; clients should normally call only `POST /api/upload`.

The IDE's `window.agent` exposes `upload_files`, `delete_file`, `delete_directory`, and `create_directory`. Supply `upload_files.files` as `{ path, content }` for UTF-8 source files or `{ path, contentBase64 }` for binary files. `mode` is optional and defaults to `merge`; use `replace` only when intentionally replacing the project's source files. The IDE tool sends uploads through the same HTTP endpoint as the user controls. The general `agentTools(runtime, log)` helper exposes the same workspace mutation tools when the runtime implements those filesystem capabilities.

This endpoint is for local development: `ide/serve.py` binds to loopback and uses a per-server token. Do not expose it on a public interface or reverse proxy without adding application authentication, workspace authorization, rate limiting and CSRF/origin controls appropriate to that deployment.

## Shared operator and agent workspace tools

The IDE exposes the validated registry at `window.agent`. The operator can inspect the same tool definitions in the **Agent tools** pane and invoke them through the workspace tool runner; agents can call the same functions through `window.agent.call(name, input)`.

The general registry includes workspace tree/info, bounded literal search, single- and multi-file reads (`read_files`), file writes/import, exact literal replacement (`replace_in_file`), create/delete operations when supported, command execution, HTTP GET requests to runtime ports, runtime state/capability reports, logs and Browser Runtime snapshots. The IDE adds project analysis, editor diagnostics, named checkpoints and the Python request/API tools when their respective runtimes are active. The first-party playground exposes the same registry pattern over its Browser Runtime workspace.

Tool inputs are validated against declared schemas. File reads/searches and mutation payloads are bounded; file paths are workspace-relative; writes do not execute the resulting files. `replace_in_file` is literal text replacement, not a patch interpreter. Checkpoint persistence is available only when the active runtime exposes snapshots.

## Operator workbench controls

The IDE includes a command palette (`Ctrl/Cmd+K`), workspace search (`Ctrl/Cmd+Shift+F`), Runtime Intelligence scan, checkpoint action, resizable panes, file/folder controls, upload/import and preview port navigation. The first-party playground provides starter selection, file create/delete/import/download, save/reset/run/stop, runtime output, an isolated preview and a tool runner. Browser Runtime uses a bounded command runner; an interactive OS shell is only available through the optional VM adapter.
