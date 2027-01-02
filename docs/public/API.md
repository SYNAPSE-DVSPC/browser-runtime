# SDK API reference (pre-1.0)

See [release checklist](RELEASING.md) before publishing a version.

## Installation and feature dependencies

Install the SDK normally to receive its core dependency plus optional runtime features:

```sh
npm install @gc_synapse/browser-runtime
npx browser-runtime-check
```

By default, npm installs the feature packages declared as optional dependencies: Pyodide, SQL.js, PGlite, Wasmoon, Ruby WASM, SWI-Prolog WASM, Monaco, xterm, Playwright and ws. Use `--omit=optional` only when you deliberately want a core-only install.

The language and Python adapters default to `/node_modules/` as their static asset base. Your web server must expose those installed package assets at that URL, or pass a different `modules` base. `browser-runtime-check` verifies expected files under the application's root `node_modules`; it cannot configure the host server.

Playwright's JavaScript package is installed automatically with the optional features, but its Chromium binary is not. Run `npx playwright install chromium` when using the remote Browser service.

Vivari is a host-owned VM provider and deliberately remains separate. Install one compatible `@vivari/core` instance in the host app, boot it once, and pass it to `VivariRuntime`. The adapter does not create a second kernel or register the preview Service Worker on the host's behalf.


## BrowserRuntime

```ts
const rt = await BrowserRuntime.create({
  workspaceId?: string,
  timeoutMs?: number,
  npmTimeoutMs?: number,
  maxProcesses?: number,
  maxOutputChars?: number,
  maxFileBytes?: number,
  maxWorkspaceBytes?: number,
  maxFiles?: number,
  maxExecutionTimeoutMs?: number,
});
```

- `fs`: `VirtualFS` instance with mkdir, read/write, readdir, stat, exists, remove, rename, snapshot and validated restore.
- `readText(path)`, `writeFile(path, data)`, `list(dir?)`, `listTree()`: workspace helpers. `listTree()` returns separate relative `files` and `directories` arrays, including empty folders.
- `createDirectory(path)`, `deleteFile(path)`, `deleteDirectory(path, recursive?)`: workspace mutations. The project root and protected `node_modules`, `.git`, and `.vivari` paths (including protected descendants) cannot be removed through these file tools.
- `exec(command, args?, { timeoutMs? })`: returns `RuntimeProcess`, with stdout/stderr streams, `wait()` and `kill()`.
- `timeoutMs` is the default for JavaScript process execution; `npmTimeoutMs` independently configures npm install/script operations (default 120 seconds). Per-command `exec(..., { timeoutMs })` overrides either default.
- `shell(line)`: runs the supported limited shell grammar (`&&`, `;`, `>`, `>>` and quoted args).
- `onPort(callback)`, `waitForPort(port, timeoutMs?)`, `request(port, path, options)` supports a `method`, `headers`, and a `body` supplied as a string, `Uint8Array`, synchronous iterable, or asynchronous iterable of string/`Uint8Array` chunks. Iterable bodies are consumed before dispatch and capped at 16 MiB; chunk boundaries are preserved for the in-runtime request object. Empty bodies are supported. The legacy `request(port, path, method, timeoutMs)` form remains supported.
- `bootstrap(template)`, `inspect()`, `save(name?)`, `load(name?)`, `dispose()`.

By default, the runtime enforces a 16 MiB per-file limit, 128 MiB total workspace size and 20,000 files; use the options to lower or raise these limits deliberately. `VirtualFS` used directly has no limits unless its constructor receives them. Watchers report the mutation path; recursive removal and restore emit a single root event, not one event per descendant.

`save()` and `load()` use IndexedDB. Supply a stable `workspaceId` when snapshots must survive reloads. Without one, an instance-unique identity prevents two runtime instances from overwriting one another, but a newly created runtime will not discover the earlier snapshot.

A request timeout rejects that request only; it does not terminate the server process. `maxExecutionTimeoutMs` caps caller-supplied execution timeouts (default five minutes). The process is stopped only by its own lifecycle, a process timeout, or runtime disposal.

## Runtime interfaces

- `ProcessRuntime`: command execution and lifecycle.
- `PortPreviewRuntime`: port notifications and HTTP requests.
- `WorkspaceFilesystem`: workspace file reads/writes/listing and optional tree/create/delete capabilities.
- `InteractiveShell`: interactive terminal interface.
- `PreviewRuntime`: preview URL and iframe attachment capabilities.
- `DevRuntime`: common process and port-preview subset.

Capabilities are intentionally not assumed to exist on every backend. The worker engine uses start-time filesystem snapshots; conflicting writes to the same path are rejected rather than silently overwritten, but a running process does not observe arbitrary live changes from other processes. Its in-runtime HTTP request object supports both `req.on("data"/"end", ...)` and `for await (const chunk of req)`; iterable request bodies preserve their supplied chunk boundaries.

## Configured project lifecycle

Resolve `.synapse/project.yml` or `browser-runtime.config.*` first, then pass the normalized plan to `createRuntimeLifecycle(provider, plan)`. The exported `RuntimeLifecycleProvider` contract is implemented structurally by BrowserRuntime, VivariRuntime and compatible host adapters.

```ts
import { BrowserRuntime, createRuntimeLifecycle } from '@gc_synapse/browser-runtime';

const runtime = await BrowserRuntime.create();
const plan = await runtime.resolveConfig();
const lifecycle = createRuntimeLifecycle(runtime, plan);
const install = await lifecycle.install();
if (install.status !== 'completed') throw new Error(install.stderr);
const preview = await lifecycle.start('development');
console.log(preview.url, lifecycle.state);
await preview.stop();
await lifecycle.dispose();
await runtime.dispose();
```

Use `build()` and `test()` for one-shot commands. Use `start('production', { build: true })` to build before production startup, or `{ install: true }` to install before startup. Startup publishes separate `process-started`, `server-listening`, `health-checking`, `routes-verified` and `ready` phases. `lifecycle.state.verification` separately tracks process start, port listening, HTTP health, routes, browser load, application mount and console checks; the latter browser checks remain `not-run` until a browser automation adapter executes them. Builds verify the configured output directory when the provider supports workspace listing. Returned sessions expose the live process and its stdout/stderr streams; `stop()` cancels the service. An AbortSignal cancels one-shot tasks and startup, and disposing the controller cancels/awaits active work without disposing the provider.

The controller does not own the provider and does not deploy infrastructure. It reports advertised capabilities and configured capability gaps. Browser-mount and console-error checks require a separate browser automation adapter; HTTP health checks are not a substitute.

## VivariRuntime

Install and boot the host provider separately, then construct the adapter:

```ts
import { Vivari } from '@vivari/core';
import { VivariRuntime } from '@gc_synapse/browser-runtime';

const vm = await Vivari.boot({ previewOrigin: 'https://your-preview-origin.example' });
const rt = new VivariRuntime(vm, '/apps/project');
const npmVersion = await rt.preparePackageManager();
await rt.writeFile('src/main.ts', source);
const text = await rt.readText('src/main.ts');
const files = await rt.list();
const url = rt.url(5173);
```

Keep one `@vivari/core` kernel in the page. The host must provide cross-origin isolation and serve the Vivari preview Service Worker from the expected origin before using iframe previews.

`preparePackageManager(timeoutMs?, signal?)` initializes Vivari's lazy npm bundle, returns its version, deduplicates concurrent initialization calls and supports cancellation with an `AbortSignal`. Call it before the first `npm install` or `npm run` in a fresh VM. The IDE does this automatically on the first project Run.

`capabilities` declares the VM-backed shell, process-spawn, workspace-filesystem, npm package-manager, port-preview and live-preview-attachment surfaces. Actual host/OS support remains a property of the VM provider.

The adapter lexically confines filesystem API paths to its configured root and rejects symlinks in paths it can inspect. It does not isolate arbitrary shell commands or replace VM-level filesystem, mount and process isolation.

## LanguageRuntime and PythonServer

`PythonServer.start(code, { packages, modules?, maxOutputChars?, signal? })` accepts an `AbortSignal` so an IDE can stop installation/initialization before a server instance is returned.

See [language setup](LANGUAGES.md). These are browser/WASM execution and preview adapters, not native process backends. Their in-memory language/database state is not included in `BrowserRuntime` VFS snapshots.

## Agent tools

`agentTools(runtime, log, extra?)` requires workspace file, process, request and inspection capabilities. It validates required/unknown properties and simple JSON types before dispatch. It includes bounded `workspace_tree`, `workspace_info`, `search_files`, `read_file`, `read_files`, exact-literal `replace_in_file`, `write_file`, `run`, `http_request`, `runtime_state`, `runtime_capabilities`, `save_workspace` and `logs` operations, with optional mutation capabilities registered when implemented by the runtime. The built-in `upload_files` tool accepts up to 500 `{ path, content }` or `{ path, contentBase64 }` entries and writes them into the runtime workspace. Existing matching paths are overwritten by default. When supported, `mode: 'replace'` removes existing project source files first while preserving protected runtime/dependency directories. `delete_file`, `delete_directory` (with optional `recursive: false` for empty folders only), and `create_directory` are registered only when the runtime exposes the corresponding filesystem capabilities. Tool outputs remain untrusted data. The IDE also exposes a local HTTP upload bridge (`POST /api/upload`) and routes its `window.agent.upload_files` tool through that same endpoint; see [DevTools](DEVTOOLS.md).
