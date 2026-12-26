# Languages and starters
## Languages (`new LanguageRuntime(name).run(code)`, no COOP/COEP needed by design; tested on a server that sends them)
| Name | npm package | License |
|---|---|---|
| python | pyodide 314.0.8 | MPL-2.0 |
| sqlite | sql.js 1.17.0 | MIT |
| postgres | @electric-sql/pglite 0.6.4 | Apache-2.0 |
| lua | wasmoon 1.16.0 | MIT |
| ruby | @ruby/3.4-wasm-wasi 2.10.1 | MIT |
| prolog | swipl-wasm 8.3.1 | BSD-2-Clause |

Serve the package files at `/node_modules/` (or pass another base URL). Each runs a single script: no package installs, web servers or terminal integration yet.

## Starters (`rt.bootstrap` names are in `projects`; VivariRuntime)
react, vue, svelte: Vite dev server with live update. express, fastify, koa, hono: a request reaches the server.
solid, preact, lit: dev server with live update. graphql, socketio (WebSocket through the preview), express-sqlite: tested too.

## Mini browser
`miniBrowser(element, vivariRuntime)`: address bar for localhost ports, back, forward, reload. It does not open outside websites, and links clicked inside a page do not update the address bar.

## Tried, not included
BiwaScheme and php-wasm expect a DOM and failed in a worker.

## Python web frameworks
`const s = await PythonServer.start(code, pythonServers.flask)` (or `django`, `fastapi`), then `s.request(path, { method, body, headers })`; `previewPython(element, s)` shows a browsable view.
Tested in Chromium: GET, JSON POST and 404 for all three; in the IDE with Flask: form sign-in, redirect, session cookie, link navigation and request logs.
Packages download from PyPI at start. Requests on a single PythonServer are serialized because its interpreter is single-worker. `maxOutputChars` caps captured interpreter output; exceeding it disposes the worker. `app` is called directly: no sockets, WebSockets, streaming or threads. The preview handles URL-encoded forms and inlines stylesheets; scripts, images and other static files loaded by URL, and file uploads, do not work. Django has no database set up.
