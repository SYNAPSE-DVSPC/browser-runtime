# Browser Runtime v0.5.8 implementation checklist

**Release theme:** Configurable, reliable, agent-ready execution infrastructure.

A checkbox is marked only when its implementation is present and the corresponding focused verification has passed. CI/release checks remain separate from local checks.

## Completed in the first implementation slice

- [x] Add inert external configuration discovery for `.synapse/project.yml`, YAML and JSON Browser Runtime config files.
- [x] Add `synapse/v1` and `browser-runtime/v1` schema identifiers.
- [x] Normalize runtime, project, commands, preview, production, deployment, environment and verification settings.
- [x] Establish configuration precedence and field provenance.
- [x] Fall back to package scripts and bounded static project detection.
- [x] Validate command strings, project-relative config paths, preview ports, health-check limits, scaling bounds, environment names and secret references.
- [x] Expose `BrowserRuntime.resolveConfig()` and export the standalone resolver/types.
- [x] Add first-class `HMRManager` with debounced VFS watches, a bounded reverse-import graph, added/changed/deleted change classification and a versioned protocol.
- [x] Add HMR adapter contract, MessagePort host connection and browser-side client.
- [x] Implement built-in linked-CSS HMR; safely fall back to reload for JS/TS changes without a compatible adapter.
- [x] Integrate HMR into the first-party isolated Browser Runtime IDE preview.
- [x] Ensure HMR managers close with BrowserRuntime disposal.
- [x] Audit SDK compilation: it uses Sucrase's AST transforms, not regex-based TypeScript rewriting.
- [x] Add a boolean object-literal regression fixture for `meta: { public: true }`.
- [x] Add focused configuration and HMR regression tests.
- [x] Add a pluggable provider-backed lifecycle controller for install/build/test/dev/production start, stop and restart.
- [x] Add structured process results, AbortSignal cancellation, port readiness, HTTP health/route checks and provider capability-gap reporting.
- [x] Verify the BrowserRuntime worker-backed server lifecycle end-to-end with the Node worker_threads test adapter.
- [x] Pass the core suite (71/71), project detector suite (17/17), TypeScript typecheck and production bundle build.
- [x] Pass release metadata validation and verify the 0.5.8 npm tarball with clean Node and TypeScript consumer checks.
- [x] Verify optional runtime assets and the default optional-dependency install from the packed tarball.
- [x] Add 0.5.8 detailed release notes, sample SYNAPSE config and migration/configuration documentation.

## Remaining v0.5.8 work

### Core execution and production lifecycle
- [x] Define the provider/adapter contract for consuming normalized execution plans.
- [x] Execute configured install/build/dev/start/test commands through explicit lifecycle APIs with cancellation and structured results.
- [x] Expose separate process-started, server-listening, HTTP health/route and browser verification states; browser load/mount/console remain explicitly `not-run` without automation.
- [x] Verify configured production output directories are non-empty when the provider exposes workspace listing; missing output fails the build result.
- [ ] Verify SPA fallback content semantics across supported providers.
- [ ] Add production SPA fallback content verification across supported providers.

### HMR expansion
- [ ] Add framework-specific in-place adapters (React Fast Refresh, Vue HMR, and other supported frameworks).
- [ ] Add HMR integration tests against a real browser-served project, not only the coordinator contract.
- [ ] Verify source-map/error overlay behavior and recovery from failed adapter updates.
- [ ] Add Chromium, Firefox and WebKit HMR coverage.
- [ ] Confirm HMR never runs in production mode.

### Browser correctness and diagnostics
- [ ] Add real browser-mounted application readiness verification.
- [ ] Capture console exceptions, failed module loads and failed resource requests.
- [ ] Distinguish a healthy HTTP server from an application that actually rendered.
- [ ] Add Vue + Vue Router + Pinia and React module-resolution fixtures.
- [ ] Add a production TypeScript/Vue regression project for semantic transpilation and dependency resolution.

### MCP and runtime intelligence
- [ ] Finalize the open SDK MCP server/tool schema and lifecycle tools.
- [ ] Expose resolved configuration and actual runtime capability profiles through MCP.
- [ ] Ensure agent tools enforce project scope, permissions, timeouts and secret redaction.
- [ ] Expand adapter conformance for Node, Python, database and WASM execution providers.

### Package and release gate
- [ ] Run the complete unit/integration/template/Vivari/browser test matrix.
- [ ] Resolve or explicitly explain any baseline test failures.
- [x] Verify clean consumer install from the packed npm artifact (`npm run verify:pack`).
- [x] Verify package exports, declarations, optional runtime assets and MIT license inclusion in the packed artifact.
- [x] Run `npm run check:release` and `npm run verify:pack`; `npm run test:release` remains pending because its browser matrix cannot start in this S.TERM image.
- [x] Update release notes and migration/configuration documentation.
- [x] Set package and lockfile version to 0.5.8.
- [ ] Publish only after all release gates are green.

## Verification note

The reduced S.TERM install initially omitted esbuild's optional Linux binary; installing the matching `@esbuild/linux-x64@0.25.0` restored builds without changing the repository manifest. The most recent core run passed 71/71 tests. The project-intelligence (17), IDE UI, preview bridge, upload, site-server (32), surface-startup, launcher, runtime-asset and package dependency checks also passed. The end-to-end browser/template/Vivari checks remain unverified in this S.TERM image: Python Playwright was installed in a project-local venv and Chromium downloaded, but Chromium cannot start because OS shared libraries such as `libglib-2.0.so.0` are absent; Firefox and WebKit binaries are not installed. Do not mark the browser matrix or full release gate complete until it runs on a host with the required browser libraries.
