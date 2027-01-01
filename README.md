# Browser Runtime

[![CI](https://github.com/SYNAPSE-DVSPC/browser-runtime/actions/workflows/ci.yml/badge.svg)](https://github.com/SYNAPSE-DVSPC/browser-runtime/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Maintained by [GC](https://github.com/gc-ed-ship) · [SYNAPSE-DVSPC](https://github.com/SYNAPSE-DVSPC)**

**Website:** [https://browser-runtime-nu.vercel.app](https://browser-runtime-nu.vercel.app/)

<p align="center"><strong>Browser-first developer infrastructure · Pre-1.0 · Experimental</strong></p>

**Build where the browser already is.** Browser Runtime is a TypeScript SDK, first-party playground and operator workspace for discovering projects, matching them to execution capabilities, and proving what actually runs.

It is not another editor skin and it is not a claim that every Node.js or server framework can run in a browser. The product is built around a stricter promise: **recognize honestly, qualify explicitly, execute in the right runtime, and preserve evidence.**

**Development requirements:** Node.js 22 or newer for installation, builds, tests and the optional server-side browser service. The default `BrowserRuntime` execution engine runs in a browser Worker and requires browser APIs such as `Worker`, `IndexedDB` and Web Crypto; it is not a Node.js process runner. The CI matrix covers supported Node.js LTS lines 22, 24 and 26.

## Project configuration and lifecycle

Browser Runtime reads `.synapse/project.yml` or Browser Runtime YAML/JSON config as inert data and resolves a normalized, provenance-aware execution plan. The resolver covers runtime requirements, install/build/test/start commands, preview settings, production output, deployment metadata, environment variable names and verification expectations without evaluating config code or executing commands.

`createRuntimeLifecycle(provider, plan)` runs configured install/build/test and manages development/production start, stop and restart. It reports process results, cancellation, port readiness, HTTP health/routes, provider capability gaps and build-output verification where the provider can list files. It does not provision infrastructure; browser mount and console verification require a browser automation adapter.

The framework-neutral HMR coordinator supports linked-CSS updates and a safe full-reload fallback for JavaScript/TypeScript changes when no compatible in-place adapter is registered. Built-in React Fast Refresh, Vue HMR and Svelte HMR adapters are not included in this release. See [external project configuration](docs/public/CONFIGURATION.md) for the schema, lifecycle API, precedence rules and security boundaries.

## The product

Browser Runtime combines four surfaces:

- **Runtime Intelligence** — bounded, read-only discovery of project roots, manifests, package managers, frameworks, build tools and source evidence. Discovery never executes project scripts or configuration.
- **Browser Runtime SDK** — worker-based JavaScript execution, a virtual filesystem, a constrained pure-JavaScript npm client, HTTP preview ports and browser/WASM language runtimes.
- **First-party playground and IDE** — explore and run supported browser-native starter projects without requiring Vivari. Use the IDE's Browser Runtime mode for its bounded worker execution or select Vivari VM for richer shell and framework workflows.
- **Operator + agent tooling** — file search, read/write/import, create/delete, command execution, project analysis, runtime inspection, logs, diagnostics and checkpoints through one validated tool registry.

The [public website](https://browser-runtime-nu.vercel.app/) is a standalone static site rooted at `site/`, with its own homepage, product pages, assets and security headers. It deploys independently and is intentionally excluded from the npm tarball. The first-party playground remains in `playground/`.

## Quick start

Install the published SDK:

```sh
npm install @gc_synapse/browser-runtime
```

For source development before publication, clone [the SYNAPSE-DVSPC repository](https://github.com/SYNAPSE-DVSPC/browser-runtime) and follow the contributor setup below.

Run this code from a browser application or browser page (not directly with `node`):

Create a browser runtime:

```ts
import { BrowserRuntime } from '@gc_synapse/browser-runtime';

const runtime = await BrowserRuntime.create({ workspaceId: 'demo-workspace' });
runtime.fs.writeFile('/workspace/hello.js', "console.log('hello from Browser Runtime')");

const result = await runtime.exec('node', ['hello.js']).wait();
console.log(result.status, result.stdout, result.stderr);
await runtime.dispose();
```

`workspaceId` is an application-assigned stable identifier for saving and restoring a virtual filesystem snapshot. Snapshots contain workspace files only; they do not persist process state, WASM databases, secrets or remote browser sessions.

### Runtime dependencies and optional features

A normal npm install includes the SDK's optional feature dependencies by default:

| Feature | Installed packages |
|---|---|
| Python | Pyodide |
| SQLite | SQL.js |
| PostgreSQL | PGlite |
| Lua | Wasmoon |
| Ruby | Ruby WASM |
| Prolog | SWI-Prolog WASM |
| IDE | Monaco Editor, xterm and xterm fit addon |
| Remote browser | Playwright and ws |

These packages are declared as `optionalDependencies`: npm installs them by default but can continue when a platform-specific optional package cannot be installed. To intentionally install only the lightweight core, use `npm install --omit=optional @gc_synapse/browser-runtime`; to restore optional features, use `npm install --include=optional @gc_synapse/browser-runtime`.

The unqualified install follows npm's `latest` dist-tag. Check [Release status](#release-status) before assuming the repository's source version is already published.

After installation, run:

```sh
npx browser-runtime-check
```

The check reports missing browser assets expected under the application's `/node_modules/` URL and server packages that cannot be resolved. `LanguageRuntime` and `PythonServer` default to that asset base; the host web server must expose those installed files there, or the caller must provide a different `modules` base URL. npm installation alone cannot configure the application's static-file routing.

The Playwright Node package is installed with the optional features, but Chromium itself is a separate browser download. Install it when using the remote Browser service with `npx playwright install chromium`.

Vivari is a host VM provider, not an implementation dependency of the adapter. Install exactly one provider in the host application with `npm install @vivari/core@1.14.2`, boot it in a cross-origin-isolated page, and pass that VM instance to `VivariRuntime`. Do not load a second Vivari kernel into the same page. Vivari iframe preview also requires its Service Worker to be supported and served by the host; StackBlitz WebContainers currently block the project Service Worker installation path.


## Run the product locally

### Start the complete product stack

```sh
npm ci
npm run setup:browser  # one-time Chromium download for the remote Browser
npm start
```

After the one-time setup, `npm start` is the single command for every development session. One command builds the browser bundle and starts the public homepage, first-party Playground, full IDE, both isolated preview hosts and the remote Chromium Browser service. Open the Playground at `http://localhost:4173/playground/`, the IDE at `http://localhost:8080/ide/`, and the Browser at `http://localhost:8080/ide/browser.html`. The Playground header links directly to the IDE and Browser; the IDE and Browser also link back to the other surfaces. Press `Ctrl+C` once to stop the stack.

The remote Browser requires the Playwright Chromium binary. Install it once with `npm run setup:browser` (or `npx playwright install chromium`) if the launcher reports that the Browser service could not start. The homepage, Playground and IDE remain available while that optional browser binary is missing.

The IDE preview also enables user-triggered file downloads inside its sandboxed preview iframe. This is required by tools such as the Conformance Lab JSON report export; downloads remain user initiated and the iframe stays sandboxed for scripts, forms and popups.

The default isolated preview origins are `4174` for the Playground and `8081` for the IDE. Ports can be changed with `HOST`, `PORT`, `PREVIEW_PORT`, `IDE_HOST`, `IDE_PORT`, `IDE_PREVIEW_PORT`, `BROWSER_HOST` and `BROWSER_PORT` environment variables. The launcher checks that every configured bind-address/port pair is free before starting, then probes the Playground bundle, IDE Browser configuration, and both first-party preview bridge assets over HTTP. If a port is already occupied, stop the older server process before starting the complete stack; the launcher intentionally refuses to mistake a stale listener for the current app. The local servers bind to loopback by default and are development tools, not a multi-tenant hosting service.

The first-party preview setup page and its Service Worker are served from the dedicated preview origin. The IDE preview server must return HTTP 200 for `/__browser-runtime-setup.html` and `/browser-runtime-preview-sw.js`; the Vivari VM's separate `/__vv-bridge.html` and `/sw.js` routes do not replace those assets. The Browser page also checks JSON response content types so an HTML 404 from a wrong or stale server is shown as a routing error rather than an opaque JSON parse exception.

### Run individual surfaces

```sh
npm run site       # build + homepage + Playground
npm run ide        # build + full IDE
npm run browser    # remote Chromium service process only
```

Use `npm start` for the integrated experience. The standalone `npm run browser` command starts the WebSocket service without provisioning the matching per-launch token for an already-running IDE; use it for service development or pair it with your own `BROWSER_TOKEN` and `BROWSER_PORT` configuration. Open `http://localhost:4173/` for the homepage. The Playground uses Browser Runtime directly; it does not boot Vivari. It currently offers Vanilla JavaScript, TypeScript, React and Vue starter paths, subject to the Browser Runtime's documented package and API compatibility boundaries.

Choose the IDE execution mode:

| Mode | Use it for | Honest boundary |
|---|---|---|
| **Browser Runtime** | Lightweight JS/TS/JSX projects, worker processes, virtual files, constrained package installation, HTTP preview and WASM scripts | Not full Node.js, not an OS shell, not a hostile-code sandbox; native packages and arbitrary Vite projects are not assumed to work |
| **Vivari VM** | Projects needing a real shell, package manager and broader framework/build-tool compatibility | Optional VM adapter; VM isolation is supplied by the provider, not by this SDK's file-path checks |

Vivari is optional. Install its pinned development environment only when you need the VM path:

```sh
sh scripts/setup-vivari.sh
npm run ide
```

The setup script downloads and builds a pinned upstream commit. Review its source and license before distributing a deployment that includes it.

## Runtime architecture

```text
Project workspace
      │
      ▼
Runtime Intelligence ── static evidence, roots, conflicts, confidence
      │
      ▼
Capability qualification ── what this project actually requires
      │
      ├── Browser Runtime ── worker + VFS + constrained package runtime + preview
      ├── VivariRuntime ──── optional VM + shell + npm + dev servers
      └── Future providers ─ remote isolated runtimes behind explicit contracts
      │
      ▼
Shared operator and agent tools ── inspect · edit · run · preview · verify
      │
      ▼
Evidence ledger ── pass · fail · blocked · not run
```

The runtime interfaces are exported separately (`ProcessRuntime`, `PortPreviewRuntime`, `WorkspaceFilesystem`, `InteractiveShell`, `PreviewRuntime` and `DevRuntime`). Not every backend implements every interface. Inspect `runtime.capabilities` and the methods available on the active runtime rather than assuming interchangeable behavior.

## Runtime Intelligence

Use `detectProject()` to inspect the active workspace without executing the project:

```ts
import { BrowserRuntime, detectProject } from '@gc_synapse/browser-runtime';

const runtime = await BrowserRuntime.create({ workspaceId: 'inspection-demo' });
runtime.fs.writeFile('/workspace/package.json', JSON.stringify({
  name: 'example', dependencies: { react: '^19.0.0' }
}));
const report = await detectProject(runtime);
console.log(report.roots, report.warnings);
await runtime.dispose();
```

The detector uses bounded file discovery and static evidence. A framework can be `recognized`, `qualified` or flagged for review; that is not an execution result. Read [Runtime Intelligence](docs/public/PROJECT_INTELLIGENCE.md) for scan budgets, evidence and qualification semantics.

## Language and backend runtimes

The SDK includes WASM script runtimes for Python, SQLite, PostgreSQL/PGlite, Lua, Ruby and Prolog. `LanguageRuntime` runs scripts in a worker; it is not a general language package manager, terminal, web server or full system runtime.

`PythonServer` provides browser-compatible WSGI/ASGI request dispatch for selected Python web frameworks. It runs in Pyodide, not Uvicorn or a real TCP server: requests are serialized, and sockets, WebSockets, streaming, threads and background tasks are not provided.

Read [language support](docs/public/LANGUAGES.md) and [the FastAPI sidecar guide](docs/public/FASTAPI_SIDECAR.md) for exact boundaries.

## Human and agent tooling

The IDE and `window.agent` share a validated workspace tool registry. Available operations include:

- Workspace tree, bounded file search, single and multi-file reads, writes, imports, folder creation and deletion.
- Literal bounded find/replace, editor diagnostics and project analysis.
- Runtime capability/state reports, process execution, HTTP requests, preview logs and Python API requests when a sidecar is active.
- Named Browser Runtime snapshots where the active backend supports persistence.

Tools validate argument types, reject unexpected fields and constrain workspace file operations. Tool outputs, terminal text, source files and preview content remain untrusted data. See [operator and agent tools](docs/public/DEVTOOLS.md).

## Verification philosophy

A capability moves through explicit evidence levels:

1. **Recognized** — static evidence suggests the framework or tool is present.
2. **Qualified** — the project requirements fit the declared adapter/runtime capabilities.
3. **Installed** — dependencies resolve within the chosen environment.
4. **Started** — the intended process starts and remains healthy.
5. **Rendered** — the preview returns the expected page.
6. **Verified** — meaningful interactions and relevant backend behavior pass.

The conformance lab records `pass`, `fail`, `blocked` and `not run` independently. A framework logo, starter or successful server boot is not enough to claim full support. We publish limitations and failures alongside successful evidence.

## React and Vue starter verification (2026-12-27)

The bundled React and Vue starter projects in the IDE's **Browser Runtime** mode have been manually verified in a real browser: both render and their starter interactions work. This confirms those first-party starter paths; it is not a claim that arbitrary React/Vue projects, every package, or every Vite configuration is compatible with the constrained worker runtime.

In the 0.5.9 release-candidate workflow for source commit `da7b730` ([run 53091522681](https://github.com/SYNAPSE-DVSPC/browser-runtime/actions/runs/53091522681)), 18 of 19 experimental template fixtures passed. Preact was the only failure: Vite reported ready and emitted an HMR update, but the preview stayed blank until the 45-second assertion timed out; console errors, page errors and failed requests were empty. This job is explicitly non-blocking. The result is specific to the listed fixtures and does not establish arbitrary-project compatibility.

## Security model

Browser workers share the security context of their origin and can access browser worker APIs and network surfaces. The SDK is **not a hardened multi-tenant sandbox**. Run untrusted customer code only in a separately isolated VM/container/provider with enforced resource limits, per-user isolation and network egress policy. A dedicated preview origin reduces exposure but does not create OS isolation.

The local IDE upload endpoint is for loopback development. The preview `postMessage` bridge is scoped to the active frame/session; it is not production authentication. The remote browser production path requires explicit per-session authentication and origin allowlisting. It creates a package-managed egress proxy that checks HTTP, HTTPS CONNECT and WebSocket destinations; the hosting environment must additionally prevent direct network egress and provide container/VM isolation and resource limits.

Read [the security model](docs/public/SECURITY.md) before deploying.

## Development and tests

```sh
npm ci
npm run typecheck
npm test
npm run test:detector
npm run test:upload
npm run test:preview-bridge
npm run test:ide-ui
npm run test:ide-api
npm run test:start-all
npm run test:site
npm run test:release
npm run test:templates
npm run verify:pack
```

Browser integration tests require Python Playwright and Chromium; Vivari tests require its setup. `test:release` is the mandatory release gate and verifies runtime assets plus a clean full-feature consumer install. Experimental template conformance runs separately and is non-blocking in CI; review its report for the exact commit and do not generalize starter evidence to arbitrary projects. Tests blocked by unavailable prerequisites are not passes. See [the release checklist](docs/public/RELEASING.md) and [existing-main workflow guidance](docs/GITHUB-SETUP.md).

## The journey

The project is trying to prove that development runtimes can become composable infrastructure: projects can be understood safely, matched to the smallest suitable execution environment, controlled by both people and agents, and verified with reproducible evidence. The first-party browser playground is the first proof point; optional VM and future remote adapters cover work that cannot responsibly run inside a browser worker.

Browser Runtime is led by **[GC (`gc-ed-ship`)](https://github.com/gc-ed-ship)** and maintained in the **[SYNAPSE-DVSPC GitHub organization](https://github.com/SYNAPSE-DVSPC)**. The organization hosts the project repository; individual contributors and maintainers will be credited by name and role with their consent. Follow the [public website](https://browser-runtime-nu.vercel.app/) for the engineering journey, product story and team information.

## Release status

The source package version is 0.5.9; npm publication and dist-tags are separate registry state. A GitHub source push does not publish a package or create a release tag, and 0.5.9 must not be described as published until npm confirms it. The release-candidate workflow for `da7b730` passed the Node 22/24/26 core jobs and the blocking browser/IDE/Vivari release-integration job; the separate non-blocking template job passed 18/19 fixtures, with Preact's blank preview still unresolved. Review [the exact CI run](https://github.com/SYNAPSE-DVSPC/browser-runtime/actions/runs/53091522681), run the mandatory release gate and npm audit, inspect the tarball, confirm publisher permissions, and verify the version and dist-tags directly with npm after publication. Public APIs may change before 1.0.

## License

MIT. Third-party runtime and asset licenses are listed in [docs/public/licenses.txt](docs/public/licenses.txt).

## Source archive layout

Source archives are built from the repository root with `python3 scripts/package-source.py --output ../browser-runtime-source.zip`. Extracted archives place `package.json`, `src/`, `ide/`, `playground/`, and `scripts/` directly in the extracted folder; there is no enclosing `sdk/` directory. The packaging regression is available as `python3 tests/package_source.py`. The release metadata check is `npm run check:release`.
