# Browser Runtime — current engineering handoff

## Release target

- Package: `browser-runtime`
- Source version: `0.5.3`
- Publisher metadata: `GC (gc_synapse)`
- Release state: source candidate only; no npm publication is implied.

## Product surfaces

- `src/`: worker runtime, virtual filesystem, constrained npm client, Runtime Intelligence, Python and WASM language runtimes, optional Vivari adapter, remote browser and shared agent/operator tools.
- `ide/`: multi-pane operator workbench with editor, explorer, terminal, preview, diagnostics, Runtime Intelligence, tool runner, Browser Runtime mode and optional Vivari VM mode.
- `playground/`: first-party browser-native playground backed directly by `BrowserRuntime`; it does not require Vivari for its supported starter paths. The header links directly to the IDE and remote Browser.
- The IDE and Browser pages link back to the other product surfaces, and `/app-config` keeps those links aligned with custom local ports.
- `site/` and root `index.html`: public homepage, product, engineering journey, team, security and documentation pages, plus favicon and social preview assets.
- `scripts/serve-site.py`: loopback-only local marketing/playground server with a separate preview origin and an explicit static-file allowlist.
- `scripts/start-all.mjs`: one-command local launcher for the homepage/Playground, IDE, both preview origins and the remote Chromium Browser service.
- `tests/`: runtime, browser, IDE, upload, preview, Python, Vivari, remote-browser, template, Runtime Intelligence and site-boundary tests.

## Execution model

`BrowserRuntime` provides worker JavaScript execution, virtual files, constrained pure-JavaScript npm support, limited HTTP preview and snapshots. It is not full Node.js, an OS shell or a hostile-code sandbox.

`VivariRuntime` is an optional VM-backed adapter for shell, npm and broader framework workflows. The isolation boundary comes from the VM provider.

`LanguageRuntime` runs single scripts through WASM engines for Python, SQLite, PostgreSQL/PGlite, Lua, Ruby and Prolog. `PythonServer` dispatches selected WSGI/ASGI requests inside Pyodide; it is not a conventional TCP server and does not provide real sockets, WebSockets, streaming, threads or background tasks.

## Product and technical direction

Runtime Intelligence discovers project roots and static framework/tool evidence without executing project code. Runtime capability declarations distinguish the built-in worker, VM and language engines. Operators and agents share the same validated workspace tool registry, including bounded search/read/write/replace, file lifecycle operations, runtime inspection and logs. Environment-specific tools (for example Python API requests) are added only when their service is active.

The product journey is documented publicly in `site/journey.html` and `docs/public/OVERVIEW.md`. The current product direction and core implementation are led by GC (`gc_synapse`). Additional contributors should be identified by name and role only with their consent.

## Verification performed for this source handoff

- JavaScript/ESM syntax checks across `src`, `ide`, `playground`, `site`, `scripts`, `server` and `tests`: passed.
- Python syntax parsing across the source and test modules: passed.
- TypeScript source check: passed using a temporary declaration-only shim for the unavailable `sucrase` package. The shim is not included in this source tree.
- `tests/upload.py`: 11 checks passed.
- `tests/preview_bridge.py`: 4 checks passed, including the Playground's exact setup URL and first-party Service Worker route.
- `tests/ide_ui.py`: 23 static UI checks passed, including Browser JSON content-type handling, route wiring, responsive controls, and stale-listener checks.
- `tests/ide_api_bridge.py`: 5 checks passed.
- `tests/site_server.py`: 5 checks passed, including CSP hash verification, configured parent origins, and source/private-path exposure boundaries.
- `tests/surface_startup.py`: 4 checks passed for Browser setup/worker serving, token delivery, and configured product-surface URLs.
- `tests/start_all.py`: 1 check passed; an existing listener is rejected before the build or any child launch.

## Not verified in this environment

The full dependency-backed TypeScript build, runtime unit suite, conformance browser runs, Vite production build and live app/browser tests were not completed. The repository's `node_modules` are not present in this source candidate, so `npm run build` cannot be completed here; the TypeScript check required a temporary declaration-only shim for `sucrase`, which is not a substitute for resolving the real package. A live Chromium Service Worker handshake was attempted, but local test navigation was blocked by the execution environment (`ERR_BLOCKED_BY_ADMINISTRATOR`). HTTP route and startup regressions are covered, but the actual rendered preview and remote Chromium session still need verification in the user's local environment.

## Local development

```sh
npm ci
npm run setup:browser  # one-time Chromium download for the remote Browser
npm start              # homepage + Playground + IDE + remote Browser + preview origins
```

The launcher checks all configured ports before starting, then validates the app configuration, Browser JSON endpoint, Playground bundle, Browser page and isolated preview assets. Stop older Browser Runtime processes before starting the new stack; it deliberately rejects occupied ports rather than reusing a stale server. Defaults: Playground `http://localhost:4173/playground/`, IDE `http://localhost:8080/ide/`, Browser `http://localhost:8080/ide/browser.html`; the remote Chromium service listens on `8090`. The site and IDE use separate preview origins. The optional Vivari setup is needed only for its VM mode:

```sh
sh scripts/setup-vivari.sh
```

## Release gates

Follow `docs/public/RELEASING.md`. Before publishing, verify package ownership/version, install dependencies from the real registry, run `npm run test:all`, run `npm run verify:pack`, review the package tarball and execute the browser/IDE conformance suite. Do not publish or describe the SDK as full framework support until those release gates pass.


## 0.5.3 local-stack route hardening

- Fixed the IDE preview handler route for `/__browser-runtime-setup.html` (the prior handler checked an underscore spelling and returned 404 to the Playground bridge).
- Added explicit HTTP regression coverage for the setup document and the first-party preview Service Worker on the IDE preview origin.
- Fixed ephemeral preview-server port selection when tests request port `0`.
- `npm start` now checks all five configured bind-address/port pairs before building/launching and verifies the site configuration, IDE Browser JSON endpoint, Playground JavaScript, Browser page, and both IDE preview bridge assets over HTTP. A stale server on a default port is rejected instead of being misidentified as the new stack.
- The Browser UI reports wrong-origin/HTML responses as actionable endpoint errors, not `Unexpected token '<'`.
- Local preview setup now accepts configurable IDE/site ports and its CSP frame-ancestor allowlist is derived from those configured ports.

Verification for this patch: preview bridge tests (4), surface startup tests (4), site-server tests (5), IDE UI static checks, IDE API bridge tests (5), JavaScript syntax, and Python compilation. A full TypeScript build and live Chromium/Vite browser session still require the project's installed npm dependencies and a local Playwright Chromium binary.
