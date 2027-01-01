# Languages, framework starters and preview boundaries

The presence of a language package or framework starter is not a claim that arbitrary projects using it are supported.

## Browser/WASM language runtimes

LanguageRuntime runs a single script in a browser worker. Optional runtime dependencies cover Python (Pyodide), SQLite (SQL.js), PostgreSQL (PGlite), Lua (Wasmoon), Ruby WASM and Prolog (SWI-Prolog WASM). A normal npm install includes optional feature dependencies; use --omit=optional only for a deliberate core-only installation.

LanguageRuntime and PythonServer default to /node_modules/ as their static asset base. The consuming web server must expose installed package assets at that URL, or the application must pass a different modules base. Run npx browser-runtime-check to validate expected files on disk; that command cannot configure the host web server.

These are browser/WASM engines, not native processes, general-purpose terminals, OS package managers or isolated customer sandboxes. Their in-memory language/database state is not included in BrowserRuntime workspace snapshots.

## Python web-framework request bridge

PythonServer supports selected Flask, Django and FastAPI request dispatch inside Pyodide. It is not a conventional TCP server. Requests are serialized through a single interpreter; real sockets, WebSockets, streaming responses, threads and background tasks are not provided. URL-encoded forms and selected preview behaviors are supported, but file uploads and arbitrary static asset serving are not equivalent to a production Python server. Django does not receive a database automatically.

See docs/public/LANGUAGES.md and docs/public/FASTAPI_SIDECAR.md for the current API and detailed constraints.

## Framework starters and HMR

BrowserRuntime exposes a smaller set of browser-worker-compatible starter templates. VivariRuntime has a broader set of VM-backed project starters. These are different execution surfaces: do not infer that every Vivari starter runs under BrowserRuntime, or that one passing starter proves compatibility with every project using that framework.

The framework-neutral HMR coordinator supports linked CSS replacement and a safe full reload for JavaScript/TypeScript changes when no compatible in-place adapter is registered. This release does not claim built-in React Fast Refresh, Vue HMR or Svelte HMR adapters. Framework-specific conformance must be recorded against the exact fixture and provider.

## Mini browser

The mini browser is a navigation surface for local preview ports supplied by VivariRuntime. It is not a general-purpose browser for arbitrary public websites.

## Verification status

For the 0.5.9 release-candidate source commit `da7b730`, GitHub Actions passed the core checks on Node 22, 24 and 26 and the blocking browser/IDE/Vivari release-integration job. The separate non-blocking template job passed 18/19 fixtures; Preact alone timed out with a blank preview after Vite reported ready and emitted an HMR update, with no console errors, page errors or failed requests. See [the exact workflow run](https://github.com/SYNAPSE-DVSPC/browser-runtime/actions/runs/53091522681). These results apply to the listed fixtures and that commit only. A test blocked by unavailable prerequisites is not a pass.
