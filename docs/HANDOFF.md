# Browser Runtime — 0.5.8 implementation handoff

## Source and package state

- Package: @gc_synapse/browser-runtime
- Source package version: 0.5.8
- npm publication at the last registry check (2026-12-31): 0.5.7; both latest and beta dist-tags pointed to 0.5.7.
- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- Active branch: main
- License: MIT
- Node engine baseline: >=22

A source commit on main does not publish to npm. The 0.5.8 package must pass the mandatory release workflow before publication. Check the npm registry again immediately before publishing.

## Delivered 0.5.8 implementation

- Inert .synapse/project.yml and Browser Runtime YAML/JSON configuration discovery and normalization.
- Schema identifiers, precedence, field provenance, validation, secret references and safe project-relative output paths.
- BrowserRuntime.resolveConfig() and standalone resolver/types.
- Framework-neutral HMR coordinator, reverse dependency tracking, versioned MessagePort protocol, linked-CSS HMR and safe JS/TS reload fallback.
- First-party isolated-preview HMR bridge with scoped session/origin checks.
- RuntimeLifecycleController / createRuntimeLifecycle for install, build, test, development/production start, stop and restart.
- Port readiness, HTTP health and route checks, provider capability-gap reporting, cancellation, structured process state and conditional build-output verification.
- Public API/configuration documentation, examples and regression tests.

## Verified evidence recorded in S.TERM

- Earlier full core run: 72/72 tests passed.
- npm run check:release: passed for 0.5.8 metadata.
- npm run verify:pack: passed; 75-file tarball with clean Node and TypeScript consumer checks.
- Project detector: 17/17 tests passed.
- Site-server: 32/32 tests passed.
- IDE UI, preview bridge, upload, IDE API, surface startup, launcher and runtime-asset checks passed.
- A later full-suite rerun exposed one scheduling-sensitive concurrency test failure (71/72); that test has been rewritten to synchronize both workers on port readiness instead of relying on 20 ms/80 ms timer order. The updated full suite must pass in CI before publication.
- Browser/Vivari end-to-end matrix was not verified in the S.TERM image because Chromium could not launch without system libraries including libglib-2.0.so.0; Firefox and WebKit were not installed.

## Shipped-scope boundaries

The lifecycle controller does not provision cloud infrastructure or publish applications. It validates process, port, HTTP health, configured routes and build output when the provider exposes the required listing capability. Browser load, application mount and console-error checks remain separate and require a browser automation adapter.

The release does not include built-in React Fast Refresh, Vue HMR or Svelte HMR adapters, nor a standalone SDK MCP server. The framework-neutral HMR coordinator and adapter contract are implemented; framework-specific integrations are not claimed.

## Publication gates

- Confirm all GitHub Actions core jobs and the mandatory browser/Vivari release-integration job pass for the final release commit.
- Review the separate non-blocking template-conformance report.
- Run the prepublishOnly gate from a supported Node.js environment.
- Inspect the generated npm tarball and verify package contents.
- Publish from the authorized npm maintainer account, then verify the published version and dist-tags directly with npm.
- Create the matching GitHub tag/release only after successful validation and publication.

The remote Browser service also requires its documented application authentication, origin allowlist, package-managed egress proxy, host-level network controls and container/VM resource limits in production. See docs/public/REMOTE_BROWSER.md and docs/public/SECURITY.md.
