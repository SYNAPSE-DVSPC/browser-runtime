# Browser Runtime 0.5.8 — implementation and release record

Release theme: configurable, provider-aware project execution with an HMR foundation.

The implementation items below are delivered. Unsupported capabilities are listed as release boundaries, not presented as completed work.

## Delivered implementation

- [x] Read .synapse/project.yml and Browser Runtime YAML/JSON configuration as inert data.
- [x] Support synapse/v1 and browser-runtime/v1 schema identifiers.
- [x] Normalize project identity, runtime/provider requirements, commands, preview, production, deployment metadata, environment references and verification expectations.
- [x] Apply explicit API override/configuration precedence, then selected project file, package scripts, static detection and defaults.
- [x] Preserve source files and field provenance; report warnings and capability gaps.
- [x] Validate commands, project-relative output paths, ports, health-check settings, scaling, environment names and secret references.
- [x] Expose BrowserRuntime.resolveConfig() and standalone resolver/types.
- [x] Add HMRManager with debounced VFS watching, a bounded reverse-import graph and added/changed/deleted change classification.
- [x] Add the versioned MessagePort protocol, host connection and preview-side client.
- [x] Apply linked CSS updates in place and safely reload JS/TS when no compatible adapter is registered.
- [x] Integrate HMR into the first-party isolated Browser Runtime IDE preview and close managers on runtime disposal.
- [x] Audit SDK TypeScript/JSX compilation and add the boolean object-literal regression fixture.
- [x] Add RuntimeLifecycleController/createRuntimeLifecycle for install, build, test, development/production start, stop and restart.
- [x] Add structured process results, AbortSignal cancellation, port readiness, HTTP health/route checks and provider capability-gap reporting.
- [x] Verify the BrowserRuntime worker-backed server lifecycle using the Node worker_threads test adapter.
- [x] Verify configured production output directories when the provider exposes workspace listing; missing/empty output fails the build result.
- [x] Export APIs/types, document configuration/lifecycle/HMR, and include the SYNAPSE configuration example.

## Recorded local verification

- [x] Earlier full core suite: 72/72 tests passed.
- [x] Project Intelligence suite: 17/17 tests passed.
- [x] TypeScript typecheck and production bundle build passed.
- [x] Release metadata validation passed.
- [x] Upgrade Sucrase to 3.35.1 and regenerate the lockfile; npm audit --audit-level=moderate reports zero vulnerabilities.
- [x] Regenerate the root and npm-distributed third-party license inventories from the current lockfile graph.
- [x] Packed consumer verification passed with clean Node and TypeScript consumers; package contained 75 files.
- [x] Default optional-dependency install and runtime-asset verification passed.
- [x] Site-server suite: 32/32 tests passed.
- [x] IDE UI, preview bridge, upload, IDE API, surface-startup and launcher checks passed.
- [x] Rerun the full core suite after replacing the timer-order concurrency fixture with a port-readiness barrier; latest local npm test passed 72/72.

## Explicit boundaries of 0.5.8

The following are not represented as shipped capabilities in this release:

- Cloud deployment provisioning or publishing infrastructure.
- Built-in React Fast Refresh, Vue HMR or Svelte HMR adapters.
- Browser-mounted application readiness, rendering and console-error verification without a browser automation adapter.
- A standalone SDK MCP server/tool endpoint.
- Full Node.js compatibility or OS-level isolation in BrowserRuntime.
- A guarantee that any framework starter implies arbitrary-project compatibility.

The HMR coordinator, adapter contract, first-party preview bridge and safe reload fallback are shipped. The lifecycle controller executes configured commands through a compatible provider and verifies process/port/HTTP/build-output states; it does not perform infrastructure provisioning.

## Mandatory release gates

- [x] GitHub Actions core matrix passed on Node 22, 24 and 26 for source commit e70f88b.
- [x] GitHub Actions browser/IDE/Vivari release-integration passed for source commit e70f88b; the complete npm run test:release sequence passed.
- [x] Review the non-blocking experimental template report: 18/19 fixtures passed; Preact failed with a blank-preview timeout despite Vite ready and no console/page/failed-request diagnostics.
- [ ] Run prepublishOnly, which runs check:release, typecheck, test:release and verify:pack.
- [ ] Inspect the final npm tarball and verify its contents.
- [ ] Publish from the authorized npm maintainer account and confirm npm version/dist-tags.
- [ ] Create the matching GitHub tag/release after validation.

The S.TERM image used for local development could not launch Chromium because OS shared libraries including libglib-2.0.so.0 were missing; Firefox and WebKit binaries were not installed. The GitHub Actions hosted browser/IDE/Vivari release-integration job passed on source commit e70f88b. The separate non-blocking template run passed 18/19 fixtures; Preact's preview frame remained blank although Vite was ready and no console/page/failed-request errors were recorded. Treat this as an unresolved Preact conformance failure, not a blocking release-gate failure.
