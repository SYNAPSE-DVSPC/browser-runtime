# Changelog

Notable user-facing changes are recorded here. Detailed engineering notes live in `docs/`.

## 0.6.2 — Vivari working-directory and startup diagnostics (2027-01-02)

- Add automatic Vivari npm lifecycle diagnostics for `build`, `dev`, `preview`, `start` and `test`, without requiring an agent diagnostic-tool call.
- Report the package manifest, declared lifecycle command, immutable project cwd, interactive shell cwd when observable, resolved Node/TypeScript entrypoint and whether that entrypoint exists. When a JavaScript entrypoint has a sibling TypeScript source file, the SDK emits a warning with the alternate path rather than assuming the source file is what npm executes.
- Track simple `cd` command sequences in interactive Vivari shells so `cd server && npm start` reports the server directory and the file actually named in the start script. Dynamic shell paths are explicitly marked unknown rather than guessed.
- Keep diagnostic inspection observational and bounded to the configured workspace; missing manifests, unsupported command forms and inspection failures do not block process startup. Symlink paths are not followed.
- Add a runtime regression that distinguishes `server/index.ts` from a stale `server/index.js`, including interactive-shell execution.
- Serve `.mjs` files from the IDE Python static server as `text/javascript`, including on Windows. This fixes Pyodide's `pyodide.mjs` import when the Windows MIME database would otherwise label the module `text/plain`; the Windows browser test checks the asset's HTTP status and JavaScript MIME type directly.
- Add real Vivari/Chromium coverage with a build step and server step launched from different working directories. It verifies module-relative `dist`, `src` and `data` resolution, serves `/vendor/vue.js` with HTTP 200 and checks the exact `.ts` start entrypoint while a stale `.js` file exists.
- Document the application-side fix: resolve assets and data relative to each ESM module using `import.meta.url`, not a process working directory that may differ between lifecycle steps.

## 0.6.1 — Diagnostics hardening and request streams (2027-01-02)

- Redact common labelled credentials at diagnostic ingestion, including nested object fields, JSON-style password/token assignments, Basic/Bearer authorization values, error messages/stacks and Vivari callback details. Redaction remains best-effort; unlabelled tokens and arbitrary secret strings cannot be reliably identified.
- Harden the exported starter hook: active hooks now require an explicitly configured exact HTTP(S) parent origin, reject unrelated message sources/origins and queue up to 100 startup diagnostics in FIFO order until the valid handshake. The default previewHook export is inert rather than trusting an arbitrary embedding page.
- Make diagnostic_feed return oldest unread retained entries first so sequential cursors do not skip records. logs remains newest-first; truncated now reports missing/evicted history rather than the existence of another page.
- Extend BrowserRuntime.request() to accept synchronous and asynchronous iterable request bodies (string/Uint8Array chunks, 16 MiB maximum), and implement async iteration on the WorkerJsEngine request object.
- Add Node regression coverage for all four findings and a Chromium browser test for startup event delivery, origin/source checks, pre-relay redaction and multi-chunk/empty/JSON request bodies. The Chromium test is part of the browser-enabled release integration job. Full IDE and end-to-end Vivari browser verification must still be assessed from the release CI run.

## 0.6.0 — Preview diagnostics and durable feedback (2027-01-01)

- Added a sequenced diagnostic journal with cursor reads, source/category metadata, source locations, stack traces, bounded retention and explicit dropped-entry/truncation reporting.
- Added first-party preview instrumentation for Browser Runtime pages: console API calls, uncaught exceptions, unhandled promise rejections, failed resources, CSP violations and fetch/XHR failures are relayed to the owning IDE session.
- Replaced wildcard preview diagnostic messaging with exact-origin, source-window and per-preview-session validation. The preview handshake binds Vivari pages to their embedding IDE origin before they can report events.
- Added an idempotent Vivari Service Worker patcher so arbitrary HTML preview documents are instrumented before application code runs, including browser-console and network failures.
- Added Vivari adapter diagnostics for VM attachment, server readiness/port lifecycle, preview attach/detach, process starts/exits, output streams, error output and teardown failures. Diagnostic callbacks are observational and do not change process outcomes.
- Exposed `diagnostic_feed` with sequence cursors and explicit retention metadata to agent tools while preserving the existing `logs` result shape.
- Added regression tests for diagnostic origin/session validation, journal cursor semantics, bounded-buffer eviction, Vivari output/process failures and idempotent Service Worker patching.
- Browser integration / real Vivari browser verification remains a mandatory release gate; an unavailable browser prerequisite is blocked, not passed.

## 0.5.9 — Regression fixes (2027-01-01)

- Stop npm command timers when child services start listening and chain that event through direct, shell-chained and nested npm scripts.
- Track pending Web Crypto and WebAssembly work so an async operation cannot be reported complete early.
- Preserve UTF-8 request bodies when browser chunks are concatenated without Node Buffer.
- Resolve framework/language/packageManager auto values from static detection, including package-manager inference from lockfiles.
- Invoke inferred package.json scripts through npm run, preserving explicitly configured commands.
- Infer npm install when package.json exists and no install command is configured.
- Fail startup quickly if a service exits during health-check verification.
- Return an actionable unsupported-capability error for Express 4/5 on WorkerJsEngine and direct users to VivariRuntime.
- Add regression tests to npm test, including WebAssembly async and Express boundary coverage.

## 0.5.8 — Source candidate (2026-12-31)

- Updated Sucrase to 3.35.1, removing the older transitive glob/minimatch dependency path; the regenerated lockfile now passes npm audit --audit-level=moderate with zero known vulnerabilities.
- Regenerated root and npm-distributed third-party license inventories from the current production and optional dependency lockfile graph.
- Added a configuration resolver for SYNAPSE `.synapse/project.yml` and native Browser Runtime YAML/JSON configuration.
- Added normalized, provenance-aware execution plans covering commands, runtime, preview, production, deployment, environment references and verification.
- Added a framework-neutral HMR coordinator with debounced workspace watching, reverse dependency tracking, versioned MessagePort transport and a safe reload fallback.
- Added `RuntimeLifecycleController` / `createRuntimeLifecycle` to run configured install/build/test commands and start, stop or restart development/production services through BrowserRuntime, VivariRuntime or compatible providers. Startup checks ports, health endpoints and configured routes, supports AbortSignal cancellation, and reports provider capability gaps.
- Added built-in linked-stylesheet HMR and connected the first-party isolated IDE preview to the HMR bridge.
- Audited the SDK compiler path and added a regression for boolean properties in TypeScript object literals; the SDK uses Sucrase AST transforms rather than the regex-based transformer found in a separate preview path.
- Added focused configuration and HMR regression tests. Full release validation remains pending.

## 0.5.7 — 2026-12-27

- Moved browser runtime feature assets, IDE editor assets, and remote-browser Node dependencies from development-only dependencies into npm optional dependencies. A normal install now includes them; `--omit=optional` deliberately installs the lightweight core only.
- Added the `browser-runtime-check` CLI and runtime-asset verification for language engines, Monaco, xterm, Playwright and WebSocket assets.
- Added clean packed-tarball checks for both a deliberately core-only install and the default full optional-feature install.
- Documented that Vivari's `@vivari/core` remains a separately installed host provider, so an application owns one VM kernel.
- Published @gc_synapse/browser-runtime@0.5.7 to npm on 2026-12-27. At publication, the registry reported both latest and beta dist-tags at 0.5.7.
- Routed remote Chromium through an IP-validating proxy for HTTP, HTTPS CONNECT and WebSocket traffic; connections are pinned to their validated destination address.
- Prevented worker execution from reporting success while fetch/body reads are pending; added HTTP request headers/bodies, binary filesystem writes and `path.dirname`/correct relative `path.join` behavior.
- Tightened runtime lockfile tarball validation to the exact configured registry origin and package/version path.


## 0.5.6 — 2026-12-26

- Enabled user-triggered downloads inside the isolated IDE preview iframe, allowing browser-based tools such as conformance report exporters to download artifacts without removing the iframe sandbox.
- Kept download permission scoped to the existing sandboxed preview; scripts, forms and popups remain separately controlled.
- Published as @gc_synapse/browser-runtime@0.5.6; at that publication the npm registry reported both latest and beta dist-tags at 0.5.6 (later superseded by 0.5.7).
- Verification clarification: the bundled React and Vue IDE starter previews in Browser Runtime mode were manually confirmed to render and respond to starter interactions in a real browser on 2026-12-27. The automated Chromium template-conformance job still reports failures for these cases, so its preview assertion/harness discrepancy remains open; this is not treated as a confirmed product failure. Manual evidence is scoped to the bundled starter fixtures, not arbitrary React/Vue project compatibility.

## 0.5.5

- Hardened Vivari filesystem directory classification and prevented the editor from opening directories as files.
- Added an explicit `EISDIR` diagnostic and focused regression coverage.

## 0.5.4

- Corrected source archive layout and added a regression test for root-level extraction.

## 0.5.3

- Fixed first-party preview setup routing and strengthened local stack startup checks.
