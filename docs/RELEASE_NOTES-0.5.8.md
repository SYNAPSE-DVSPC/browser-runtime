# Browser Runtime 0.5.8 — configurable execution and HMR foundation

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

The separate SYNAPSE/browser-preview regex transpiler issue still needs to be fixed in its own project; this release does not claim that it has been repaired by the SDK compiler audit.

## Verification evidence

Verified in the S.TERM workspace:

- `npm run typecheck` — passed.
- `npm run build` — passed.
- `npm test` — 71/71 tests passed.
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

## Release status

This is an unreleased 0.5.8 implementation commit. It has not been published to npm. The complete release gate, browser compatibility matrix, framework-specific HMR adapters and MCP tool surface remain outstanding. Provider-backed command lifecycle APIs are now implemented, but deployment provisioning and production artifact verification remain future work.
