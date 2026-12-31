# Browser Runtime 0.5.8 — configurable execution and HMR foundation

## Dependency audit

Sucrase is updated to 3.35.1. This removes the previous transitive glob@10.5.0 / minimatch@9.0.9 dependency chain. The regenerated package lockfile passes npm audit --audit-level=moderate with zero reported vulnerabilities. Both docs/licenses.txt and the npm-distributed docs/public/licenses.txt were regenerated from the reachable production and optional dependency graph. The audit is now part of the mandatory publication workflow.

## Project configuration

Browser Runtime 0.5.8 introduces a declarative project configuration resolver. It reads `.synapse/project.yml` / `.synapse/project.yaml` and Browser Runtime YAML/JSON configuration files as inert data, then normalizes configuration into a versioned execution plan.

The plan includes project identity and detected framework information, runtime provider/environment/package-manager requirements, install/dev/build/start/test commands, preview settings, production output and start settings, deployment metadata, environment variable names, secret references, and verification expectations.

Configuration precedence is explicit API overrides, explicit API configuration, selected project configuration, package script fallbacks, static project detection, and runtime defaults. The resolver reports its source files, field provenance, and non-fatal warnings. It does not evaluate JavaScript configuration, execute commands, install packages, resolve secret values, provision infrastructure, or deploy projects.

New SDK surface:

- `BrowserRuntime.resolveConfig(options?)`
- `resolveRuntimeConfig(source, options?)`
- `RuntimeConfigDocument`, `RuntimeConfigOptions`, and `ResolvedRuntimeConfig`

See [External Project Configuration](public/CONFIGURATION.md) for file formats, schema identifiers, examples, precedence, and security boundaries.

## Configured execution lifecycle

Added `RuntimeLifecycleController` and `createRuntimeLifecycle(provider, plan)`. The controller consumes the normalized `.synapse` execution plan and exposes install, build, test, development start, production start, stop and restart operations. It publishes staged lifecycle state (`process-started`, `server-listening`, `health-checking`, `routes-verified`, `ready`), preserves process stdout/stderr streams, accepts AbortSignal cancellation, waits for the configured port and checks health/verification routes before reporting readiness. The state keeps browser load, application mount and console checks distinct and marks them `not-run` without a browser automation adapter. Successful builds verify configured output directories when the provider exposes workspace listing; missing or empty output is a failed build result. Lifecycle phases and verification state distinguish process start, port listening, HTTP health and routes from browser load/mount/console stages that are still `not-run` without browser automation.

The provider boundary is structural: BrowserRuntime, VivariRuntime and compatible host adapters can be passed directly. Lifecycle state reports provider capabilities and configured capability gaps. The controller cancels/awaits active commands and services on disposal, supports stop/restart and recovery after unexpected service exits, but does not dispose the provider or perform infrastructure deployment. Browser mount and console-error checks remain browser-automation responsibilities; HTTP checks do not claim to verify either.

## HMR foundation rewrite

This release adds a framework-neutral HMR coordinator and a first-party isolated-preview bridge:

- Debounced workspace watching with generated/dependency paths excluded.
- Bounded reverse dependency graph for relative JavaScript/TypeScript module imports.
- Added, changed, and deleted file classification.
- A versioned `browser-runtime/hmr` MessagePort protocol.
- A strict adapter contract: an adapter returning `true` promises it has already applied the update and kept the preview consistent.
- Built-in linked-stylesheet replacement for CSS changes.
- Deterministic full-page reload fallback for JavaScript/TypeScript changes when no compatible adapter is registered.
- Automatic HMR manager teardown when BrowserRuntime is disposed.
- IDE integration for the isolated Browser Runtime preview, including scoped session/origin checks and preview diagnostics.

This release does **not** claim built-in React Fast Refresh, Vue HMR, or Svelte HMR adapters. Those are subsequent compatibility work. The coordinator and adapter contract establish the transport and lifecycle boundary first.

New SDK surface:

- `BrowserRuntime.createHMR(options?)`
- `HMRManager`, `HMRAdapter`, `HMRChange`
- `connectHMRClient(port, options?)`

## Compiler correctness regression

The Browser Runtime SDK's current TS/JSX compiler uses Sucrase AST transforms. It does not use the regex-based TypeScript rewriting path identified in the separate SYNAPSE preview investigation. A regression test now verifies that boolean values in typed object literals such as `meta: { public: true }` survive SDK transpilation.

This SDK regression test is scoped to the Browser Runtime compiler. It does not evaluate or make a status claim about the separate SYNAPSE preview transpilation pipeline.

## Verification evidence

Verified in the S.TERM workspace:

- `npm run typecheck` — passed.
- `npm run build` — passed.
- npm test — 72/72 tests passed.
- `npm run test:detector` — 17/17 tests passed.
- `npm run test:ide-ui` — all checks passed.
- `npm run test:preview-bridge` — passed.
- `npm run test:surfaces` — 4/4 tests passed.
- `npm run test:start-all` — passed.
- `npm run check:runtime-assets` — all documented optional feature assets passed.
- `npm run verify:runtime-dependencies` — passed.
- Upload, IDE API, source archive, site-server (32 checks), and diff whitespace checks — passed.
- `npm run verify:pack` — passed for `@gc_synapse/browser-runtime@0.5.8`; the latest verified 0.5.8 tarball passed clean Node imports, core runtime smoke and strict TypeScript consumer checks.

### Browser test environment limitation

The S.TERM image did not include Python Playwright or the system browser libraries. Python Playwright 1.65.2 and Chromium 159 were installed in an isolated workspace, but Chromium could not start because libraries including `libglib-2.0.so.0` were unavailable. Firefox and WebKit binaries were not installed. The browser/template/Vivari end-to-end matrix was therefore **not verified** in this environment and must run on a host with the required browser system libraries before publication.

## Shipped-scope boundaries

The 0.5.8 implementation includes configuration resolution, provider-backed command lifecycle, HTTP readiness/route checks, conditional build-output verification and the framework-neutral HMR transport.

This release does not claim cloud deployment provisioning, built-in React Fast Refresh/Vue HMR/Svelte HMR, browser-mounted application verification without an automation adapter, or a standalone SDK MCP server. Those capabilities are not simulated by the APIs in this release.

After replacing the timer-order concurrency fixture with a port-readiness barrier, the latest local npm test run passed 72/72 tests. The new dependency tree also passed npm audit --audit-level=moderate with zero vulnerabilities. The GitHub Actions core matrix passed on Node 22, 24 and 26 for source commit e70f88b. The blocking browser/IDE/Vivari release-integration job also passed on that commit, including the complete npm run test:release sequence.

The local S.TERM environment could not launch Chromium because required OS libraries were absent, so its local browser/Vivari matrix was not counted as a pass. GitHub Actions provided the hosted browser/Vivari environment and the mandatory release-integration job passed on source commit e70f88b. The separate experimental template job passed 18 of 19 fixtures; Preact timed out waiting for preview content despite Vite reporting ready and no console/page/failed-request diagnostics. This is non-blocking but remains an open Preact conformance failure. npm publication must follow final tarball inspection.
