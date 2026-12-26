# Browser Runtime — release preparation handoff

## Source candidate

- Package: `browser-runtime`
- Version: `0.5.6`
- Package author: GC (https://github.com/gc-ed-ship)
- GitHub organization: https://github.com/SYNAPSE-DVSPC
- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- License: MIT
- Node engine baseline: `>=22`
- Release state: GitHub/npm release not yet created by this preparation task.

## Product surfaces

- `src/`: worker runtime, virtual filesystem, constrained npm client, Runtime Intelligence, Python/WASM language runtimes, optional Vivari adapter, remote Browser and shared agent/operator tools.
- `ide/`: multi-pane IDE with editor, explorer, terminal, preview, diagnostics, Runtime Intelligence, tool runner, Browser Runtime mode and optional Vivari VM mode.
- `playground/`: first-party browser-native playground backed directly by `BrowserRuntime`.
- `site/` and root `index.html`: homepage, product, journey, team, security and documentation surfaces. The Team page identifies GC (`gc-ed-ship`) and SYNAPSE-DVSPC without inventing additional contributors.
- `scripts/start-all.mjs`: one-command local launcher for homepage/Playground, IDE, isolated preview hosts and the remote Chromium Browser service.
- `tests/`: runtime, browser, IDE, upload, preview, Python, Vivari, remote Browser, template, Runtime Intelligence, source-packaging and site-boundary tests.

## Execution boundaries

`BrowserRuntime` provides worker JavaScript execution, a virtual filesystem, constrained pure-JavaScript npm support, limited HTTP preview and workspace snapshots. It is not full Node.js, an OS shell or a hardened hostile-code sandbox.

`VivariRuntime` is an optional VM-backed adapter for shell, npm and broader framework workflows. The isolation boundary comes from the configured VM provider.

`LanguageRuntime` runs individual scripts through browser/WASM engines for Python, SQLite, PostgreSQL/PGlite, Lua, Ruby and Prolog. It is not a general package-managed language environment.

`PythonServer` dispatches selected WSGI/ASGI requests inside Pyodide. It is not a conventional TCP server and does not provide real sockets, WebSockets, streaming, threads or background tasks.

## Release preparation changes

- Added canonical repository, homepage and issue tracker metadata for `SYNAPSE-DVSPC/browser-runtime`.
- Updated project lead identity to GC (`gc-ed-ship`) and documented SYNAPSE-DVSPC as the repository organization.
- Updated package Node engine baseline to `>=22`; Node 20 is end-of-life.
- Added release metadata validation, security policy, Code of Conduct, issue/PR templates, CODEOWNERS, Dependabot and tag-based release validation.
- Refreshed README, contributor docs, team page, release instructions, changelog and 0.5.6 release notes.
- Kept npm publication manual; no credentials are committed and no publish action runs in CI.

## Verification status for this preparation

The archive passed ZIP integrity validation before edits. Source files were inspected and release metadata was cross-checked. This environment cannot reach `registry.npmjs.org` (DNS resolution fails), so npm package ownership/version availability and registry-backed `npm ci` cannot be verified here. The dependency-backed build, `npm run test:all`, `npm run verify:pack`, and `npm publish --dry-run` remain mandatory before release. The user's live Conformance Lab result of 26/26 is separate evidence for the Conformance Lab/runtime integration; it is not a substitute for the SDK package release gate.

## Commands

```sh
npm ci
npm run check:release
npm run typecheck
npm run test:all
npm run verify:pack
npm pack --dry-run --json
```

Do not publish until all required commands complete successfully on Node 22, 24 or 26 and the npm package owner confirms the package namespace.
