# Browser Runtime — product overview

## What we are building

Browser Runtime is a browser-first developer runtime SDK and product workspace. It combines read-only project discovery, declarative project configuration, capability-aware execution, a first-party playground/IDE, optional VM integration, preview, diagnostics and shared human/agent tooling.

The goal is not to select a framework logo and hope. A workspace is inspected first, its requirements are resolved into an execution plan, those requirements are compared with the active provider's actual capabilities, and execution is checked through observable evidence.

## Project understanding and configuration

Runtime Intelligence performs bounded, read-only inspection of project roots, manifests, package managers, build tools, languages, framework evidence and selected source imports. Discovery does not execute package scripts or project configuration.

The SDK can also read .synapse/project.yml or Browser Runtime YAML/JSON configuration as inert data. It resolves a normalized plan containing project identity, runtime requirements, install/dev/build/start/test commands, preview settings, production output/start settings, deployment metadata, environment variable names, secret references and verification expectations. Explicit API and selected project configuration take precedence over package script fallbacks, static detection and defaults. Config loading does not run commands, evaluate JavaScript configuration, resolve secrets, provision infrastructure or deploy an application.

## Provider-backed lifecycle

The RuntimeLifecycleController consumes a resolved plan through BrowserRuntime, VivariRuntime or another compatible provider. It provides install, build, test, development/production start, stop and restart operations, structured process output, cancellation, port readiness, HTTP health checks, configured-route checks, capability-gap reporting and build-output validation when the provider can list files.

The lifecycle controller does not provision cloud infrastructure or publish applications. Its process, port and HTTP verification stages are distinct from browser load, application mount and console-error verification. Those browser-only stages remain not-run until a browser automation adapter performs them.

## HMR boundary

The framework-neutral HMR coordinator watches workspace changes, tracks relative module dependencies and communicates through a versioned MessagePort protocol. Linked CSS can be replaced in place. JavaScript/TypeScript changes safely fall back to a full reload unless a compatible adapter confirms it applied the update. This release does not claim built-in React Fast Refresh, Vue HMR or Svelte HMR adapters.

## Product surfaces

- Public site: product, journey, team, documentation and security story.
- First-party Playground: lightweight browser-native starter workflows using BrowserRuntime.
- IDE: editor, explorer, terminal/command runner, preview, Runtime Intelligence, diagnostics, tool console and optional Vivari VM mode.
- SDK: BrowserRuntime, VivariRuntime, LanguageRuntime, PythonServer, Runtime Intelligence, agent tools and Remote Browser facilities.

## Execution boundaries

BrowserRuntime provides browser Worker JavaScript execution, a virtual filesystem, a constrained pure-JavaScript npm client, limited Node-compatible APIs, HTTP preview and workspace snapshots. It is not full Node.js, an OS shell or a hardened hostile-code sandbox.

VivariRuntime provides an optional VM-backed shell/process path, npm and broader development-server compatibility. The configured VM provider supplies the OS-level isolation boundary.

LanguageRuntime runs selected scripts through browser/WASM engines for Python, SQLite, PostgreSQL/PGlite, Lua, Ruby and Prolog. It is not a general package-managed native toolchain.

PythonServer dispatches selected WSGI/ASGI applications inside Pyodide. It is not a conventional TCP server and does not provide real sockets, WebSockets, streaming, threads or background tasks.

Remote Browser is an optional authenticated Playwright service. Production deployment requires an application authentication callback, origin allowlist, package-managed egress proxy, host-level direct-egress restrictions and container/VM resource isolation.

## People and project stewardship

Browser Runtime is led by [GC (gc-ed-ship)](https://github.com/gc-ed-ship) and maintained within the [SYNAPSE-DVSPC GitHub organization](https://github.com/SYNAPSE-DVSPC). The canonical source repository is [SYNAPSE-DVSPC/browser-runtime](https://github.com/SYNAPSE-DVSPC/browser-runtime). Contributor names and roles are credited with their consent.

## Preview diagnostics (0.6.0 source candidate)

Browser Runtime and Vivari now have a shared page-level diagnostic protocol. Browser Runtime instruments proxied preview HTML, and the generated Vivari preview Service Worker injects instrumentation into arbitrary project HTML before application scripts run. The IDE correlates browser-console/error/network signals with Vivari process and server lifecycle events. Events are origin- and session-validated, sequenced, bounded and incrementally readable with a cursor and explicit truncation/eviction metadata. This is observability rather than a full debugger; strict CSP, cross-origin child frames and browser-internal-only errors remain outside the page instrumentation boundary. The 0.6.0 source candidate is not considered release-verified until its browser/Vivari release gate passes.

## Evidence standard

Each adapter or project fixture must identify the exact runtime/framework version, configuration, environment, dependencies, startup/readiness result, rendered preview, interaction/API/database checks, limitations, failures and blocked prerequisites. Recognition, qualification, install, process start, HTTP health, browser render and interaction verification remain separate states.

For the 0.5.9 release-candidate source commit `da7b730`, GitHub Actions passed the core checks on Node 22, 24 and 26, including npm audit, runtime-asset checks, release metadata validation, typechecking, `npm test` and package verification. The blocking browser/IDE/Vivari release-integration job also passed. The separate non-blocking template run passed 18 of 19 fixtures. Preact alone failed: Vite reported ready and emitted an HMR update, but the preview stayed blank until the 45-second assertion timed out; console errors, page errors and failed requests were empty. See [the exact workflow run](https://github.com/SYNAPSE-DVSPC/browser-runtime/actions/runs/53091522681). These results describe that commit and fixture set only.

## Manual evidence and automated conformance

Earlier manual browser observations for bundled React/Vue IDE starters apply only to those starter fixtures and their tested environment. Automated template results are a separate evidence stream. Consult the release workflow for the current run and do not generalize starter results to arbitrary React or Vue applications.
