# Languages and starters

## Install and serve runtime assets

A normal install of `@gc_synapse/browser-runtime` includes the runtime packages below as npm optional dependencies. npm installs optional dependencies by default; use `--omit=optional` only for a deliberately core-only deployment.

| Language / feature | Package(s) |
|---|---|
| Python | `pyodide` |
| SQLite | `sql.js` |
| PostgreSQL | `@electric-sql/pglite` |
| Lua | `wasmoon` |
| Ruby | `@ruby/wasm-wasi`, `@ruby/3.4-wasm-wasi` |
| Prolog | `swipl-wasm` |
| IDE editor | `monaco-editor`, `@xterm/xterm`, `@xterm/addon-fit` |

Run `npx browser-runtime-check` after installation. It verifies the package files expected by each feature under the application's root `node_modules`.

`LanguageRuntime` and `PythonServer` default to the static asset base `/node_modules/`. The host web server must expose the installed package files at that URL. If the host serves them from another location, pass the matching base URL:

```ts
const python = new LanguageRuntime('python', '/assets/runtime-modules/');
const server = await PythonServer.start(code, {
  packages: ['flask'],
  modules: '/assets/runtime-modules/',
});
```

This is a static asset routing requirement, not another npm installation. A package being present on disk does not automatically make it addressable from a browser URL.

## Language runtimes

`new LanguageRuntime(name, modules?).run(code)` runs a single script in a browser worker. The default module URL is `/node_modules/`.

| Name | Runtime | Boundary |
|---|---|---|
| python | Pyodide | Single script; packages installed from PyPI at runtime |
| sqlite | SQL.js | In-memory SQLite database |
| postgres | PGlite | In-browser PostgreSQL / WASM |
| lua | Wasmoon | Lua script execution |
| ruby | Ruby WASM | Ruby script execution |
| prolog | SWI-Prolog WASM | Prolog script execution |

These are browser/WASM runtimes, not native processes, full terminals or general operating-system package managers. Their in-memory language/database state is not included in `BrowserRuntime` VFS snapshots.

## Python web frameworks

`PythonServer.start(code, { packages, modules? })` supports the included Flask, Django and FastAPI server configurations. It dispatches WSGI/ASGI requests in Pyodide rather than opening a real TCP socket.

Tested in Chromium: GET, JSON POST and 404 for all three; in the IDE with Flask: form sign-in, redirect, session cookie, link navigation and request logs.

Packages download from PyPI at startup. Requests on a single PythonServer are serialized because its interpreter is single-worker. `maxOutputChars` caps captured interpreter output; exceeding it disposes the worker. The app is called directly: no sockets, WebSockets, streaming or threads. The preview handles URL-encoded forms and inlines stylesheets; scripts, images and other static files loaded by URL, and file uploads, do not work. Django has no database set up.

## Project starters

The `projects` collection describes starter projects for `VivariRuntime`; `BrowserRuntime` exposes the smaller `templates` set that is compatible with its worker execution model.

Vivari starters include React, Vue and Svelte via Vite; Solid, Preact and Lit; Express, Fastify, Koa, Hono; GraphQL and Socket.IO; plus selected database and language templates. A template is a starting fixture, not a claim that arbitrary projects using that framework are compatible.

## Mini browser

`miniBrowser(element, vivariRuntime)` provides an address bar for localhost ports, back, forward and reload. It does not open outside websites, and links clicked inside a page do not update the address bar.

## Tried, not included

BiwaScheme and php-wasm expect a DOM and failed in a worker.


Express 4 and 5 are not supported by the default WorkerJsEngine. Express projects need a fuller Node and OS environment; use VivariRuntime with its VM shell and process-spawn capabilities. Static detection is not a guarantee of default-engine execution support.
