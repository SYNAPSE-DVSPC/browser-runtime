# Browser Runtime — product overview

## What we are building

Browser Runtime is a browser-first developer runtime SDK and product workspace. It combines project discovery, capability-aware execution, a first-party playground, optional VM integration, preview, diagnostics and shared human/agent tooling.

The intended experience is not “select a framework logo and hope.” A workspace is inspected first, its requirements are compared with explicit runtime capabilities, a suitable adapter is selected, and the result is checked through observable evidence.

## What we are trying to prove

1. **Safe project understanding:** messy, scattered and nested projects can be discovered through bounded static inspection without running their scripts or configuration.
2. **Capability-aware execution:** different runtime backends can expose truthful capabilities instead of claiming to be interchangeable.
3. **Browser-native usefulness:** a useful class of JavaScript/TypeScript/JSX workflows can run in a browser worker with a virtual filesystem and preview, without requiring an external VM.
4. **Composable escape hatches:** when a project needs full shell, native dependencies or OS capabilities, an optional VM/remote runtime can supply them without making it a hard dependency for all users.
5. **Human/agent parity:** operators and AI agents can work against the same workspace, tools, diagnostics and evidence.
6. **Evidence-led support:** recognized, qualified, installed, started, rendered and verified remain separate states.

## The product surfaces

- Public site: product, journey, team, documentation and security story.
- First-party playground: lightweight browser-native starters using `BrowserRuntime` directly.
- IDE: editor, explorer, terminal/command runner, preview, Runtime Intelligence, diagnostics, tool console and optional Vivari mode.
- SDK: `BrowserRuntime`, `VivariRuntime`, `LanguageRuntime`, `PythonServer`, Runtime Intelligence, agent tools and remote browser facilities.

## Current execution boundaries

`BrowserRuntime` provides worker JavaScript execution, a virtual filesystem, a constrained pure-JavaScript npm client, a limited built-in API surface, HTTP preview ports and workspace snapshots. It is not full Node.js and does not offer an OS shell or hardened isolation.

Its normal npm install also installs optional feature packages for the WASM language engines, IDE editor assets and remote-browser Node modules. Use `npm install --omit=optional` for an intentionally core-only install. Vivari remains a separately installed host provider so the page owns one VM kernel.

Its normal npm install also installs optional feature packages for the WASM language engines, IDE editor assets and remote-browser Node modules. Use `npm install --omit=optional` for an intentionally core-only install. Vivari remains a separately installed host provider so the page owns one VM kernel.

`VivariRuntime` provides a VM-backed shell/process path, npm and preview/live-update integration. It is optional and its OS-level security boundary comes from the VM provider.

`LanguageRuntime` executes single scripts in browser/WASM workers for Python, SQLite, PostgreSQL/PGlite, Lua, Ruby and Prolog. It is not a full package-managed toolchain for each language.

`PythonServer` dispatches selected WSGI/ASGI apps through Pyodide. It is not a conventional TCP server and does not provide real sockets, WebSockets, streaming, threads or background tasks.

## Declarative project configuration and lifecycle

The SDK can read .synapse/project.yml or Browser Runtime YAML/JSON configuration as inert data and resolve a normalized execution plan. Configuration discovery does not evaluate JavaScript, run project commands, install dependencies, resolve secret values or deploy infrastructure. Explicit API/project configuration takes precedence over package script fallbacks and static detection.

A provider-backed lifecycle controller can execute configured install/build/test commands and start, stop or restart development/production processes. It reports process, port, HTTP health and configured-route checks separately. It does not provision cloud infrastructure, and HTTP readiness is not proof that a browser mounted or rendered the application.

## HMR boundary

The framework-neutral HMR coordinator watches workspace changes, tracks relative module dependencies and communicates through a versioned MessagePort protocol. Linked CSS can be replaced in place. JavaScript/TypeScript changes fall back to a full reload unless a compatible framework adapter confirms that it applied the update. This is not a claim of built-in React Fast Refresh, Vue HMR or Svelte HMR.

## Public proof standard

Each adapter is tested independently. The record must identify:

- Exact framework/runtime and version.
- Project fixture and configuration shape.
- Environment and dependency installation result.
- Startup/readiness result.
- Preview/render result.
- Interaction/API/database checks.
- Limitations, failures and blocked prerequisites.

A passing starter does not imply full framework compatibility. We will publish negative results and gaps, not hide them.

### Manual browser evidence and automated conformance

On 2026-12-27, the bundled React and Vue IDE starter paths in **Browser Runtime** mode were manually confirmed to render and respond to their starter interactions in a real browser. The automated Chromium template-conformance job still reports failures for these paths. Until the test harness is reconciled, report this as an automated-test discrepancy rather than a verified framework-preview failure. This evidence applies to the first-party starter fixtures only; arbitrary React/Vue projects still require their own qualification and verification.

## People and contribution

The current product direction and core implementation are led by **[GC (`gc-ed-ship`)](https://github.com/gc-ed-ship)** within the [SYNAPSE-DVSPC GitHub organization](https://github.com/SYNAPSE-DVSPC). We will introduce maintainers and contributors by name and role only with their consent. The project is intended to grow through adapter ownership, conformance fixtures, runtime research, documentation and operator/agent tooling.
