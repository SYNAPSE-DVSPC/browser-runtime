# Browser Runtime — 0.5.8 implementation handoff

## Current release state (checked 2026-12-31)

- Package: @gc_synapse/browser-runtime
- Repository package version: 0.5.8
- Published npm version: 0.5.7
- npm dist-tags: latest = 0.5.7; beta = 0.5.7
- Source branch: main
- Source state: the 0.5.8 implementation is committed to main; it is not published to npm and no v0.5.8 release tag should be created until the release gates pass.
- License: MIT
- Node engine baseline: >=22
- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- Project lead: GC (https://github.com/gc-ed-ship)

## 0.5.8 implementation delivered

- Declarative .synapse/project.yml and Browser Runtime YAML/JSON configuration discovery and normalization.
- Configuration precedence, field provenance, schema validation, secret references and safe project-relative output paths.
- BrowserRuntime.resolveConfig() and standalone resolver exports.
- Framework-neutral HMR coordinator, reverse dependency tracking, versioned MessagePort protocol, linked-CSS HMR and safe full-reload fallback.
- First-party isolated-preview HMR bridge with scoped session/origin checks.
- RuntimeLifecycleController / createRuntimeLifecycle for install, build, test, development/production start, stop and restart.
- Port readiness, HTTP health checks, route checks, capability-gap reporting, cancellation, structured process state and output-directory verification where provider listing is available.
- API/configuration documentation, examples, release notes and focused regression tests.

## Verification evidence

- npm test: 72/72 core tests passed.
- npm run check:release: passed for 0.5.8 metadata.
- npm run verify:pack: passed; 75-file tarball, 344,696 bytes, clean Node and TypeScript consumer checks.
- git diff --check: passed before the source commit.
- The provider-backed BrowserRuntime worker server lifecycle is tested end-to-end.

GitHub CI for the 0.5.8 lifecycle commit completed successfully. Recheck CI on this documentation follow-up before publication. The Chromium/Firefox/WebKit and browser-served HMR/Vivari end-to-end matrix was not verified in the constrained S.TERM container: Chromium could not launch because libglib-2.0.so.0 was unavailable, and Firefox/WebKit binaries were not installed. Do not count those browser checks as passed.

## Remaining 0.5.8 release work

- Run the full mandatory npm run test:release gate on a host with the required browser system libraries and Vivari setup.
- Verify browser-served HMR, browser mount/readiness, console and network diagnostics.
- Add framework-specific React Fast Refresh/Vue/Svelte HMR adapters and fixtures.
- Complete the browser compatibility matrix and review the experimental template conformance report.
- Review package contents and release metadata, then publish from an authorized npm maintainer account.
- After publication succeeds, confirm npm dist-tags and create the matching GitHub release/tag.

## Execution boundaries

BrowserRuntime provides browser Worker JavaScript execution, a virtual filesystem, a constrained pure-JavaScript npm client, HTTP preview and workspace snapshots. It is not full Node.js, an OS shell or a hardened hostile-code sandbox.

VivariRuntime adapts a host-owned VM provider for shell/process workflows. The provider supplies the OS-level isolation boundary.

The lifecycle controller executes configured commands through a compatible provider and verifies port/HTTP readiness. It does not provision infrastructure or claim browser-mounted application readiness without a browser automation adapter.

LanguageRuntime provides browser/WASM script runtimes. PythonServer dispatches selected WSGI/ASGI requests inside Pyodide; it is not a conventional TCP server.

## Useful commands

~~~sh
npm ci
npm run check:release
npm run typecheck
npm test
npm run test:release
npm run verify:pack
npm publish --dry-run --access public --tag beta
~~~

Do not publish while mandatory checks are blocked or failing. npm publication is a deliberate maintainer action; no npm token belongs in the repository.
