# SDK API overview (pre-1.0)

This compact root-level API page is an entry point, not the full reference. The maintained public reference is [docs/public/API.md](public/API.md); project configuration and lifecycle behavior are documented in [docs/public/CONFIGURATION.md](public/CONFIGURATION.md).

## Main runtime surfaces

- BrowserRuntime.create(options) creates the browser Worker-backed execution runtime.
- runtime.fs exposes the virtual workspace filesystem, snapshots and restore.
- runtime.exec(command, args, options) starts a bounded worker process; the returned process exposes output subscriptions, wait() and kill().
- runtime.waitForPort(port, timeout) and runtime.request(port, path, options) coordinate HTTP preview.
- runtime.resolveConfig(options?) discovers and normalizes .synapse/project.yml or Browser Runtime YAML/JSON project configuration without evaluating it.
- runtime.createHMR(options?) creates a workspace HMR coordinator. Linked CSS updates are supported; JavaScript/TypeScript safely reload unless a compatible adapter applies the update.
- createRuntimeLifecycle(provider, plan) creates a provider-backed controller for configured install/build/test and development/production start/stop/restart workflows.

## Provider and auxiliary surfaces

- VivariRuntime adapts a host-owned VM for shell, process, filesystem and preview capabilities.
- LanguageRuntime runs supported browser/WASM language scripts.
- PythonServer dispatches selected WSGI/ASGI requests through Pyodide; it is not a TCP server.
- Runtime capabilities are provider-specific. Inspect the active provider rather than assuming all backends implement the same interfaces.

The lifecycle controller does not provision deployment infrastructure. Browser-mounted application readiness, rendering and console verification require a browser automation adapter; HTTP health and route checks are separate evidence.
