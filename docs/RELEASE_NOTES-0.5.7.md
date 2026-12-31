# Browser Runtime 0.5.7 — runtime dependency installation

Published to npm as @gc_synapse/browser-runtime@0.5.7 on 2026-12-27.

## Runtime dependencies are part of the install contract

The SDK previously declared its browser-loaded language runtimes, IDE editor assets and remote-browser Node modules as `devDependencies`. They were present in the development checkout but npm did not install them for downstream applications. That was inconsistent with runtime code that loads their files from the application's `/node_modules/` URL.

For 0.5.7, these feature packages are moved to `optionalDependencies`:

- Pyodide, SQL.js, PGlite, Wasmoon, Ruby WASM and SWI-Prolog WASM.
- Monaco Editor, xterm and the xterm fit addon.
- Playwright and ws for the remote-browser server and agent client.

npm installs optional dependencies by default and allows consumers to omit them intentionally with `--omit=optional`. See the npm documentation for [optional dependencies](https://docs.npmjs.com/cli/configuring-npm/package-json/#optionaldependencies).

## New installation diagnostics

The `browser-runtime-check` command checks that all documented runtime packages and browser assets are present under the consuming project's `node_modules` directory:

```sh
npx browser-runtime-check
```

The SDK release gate also runs a clean packed-tarball consumer install with optional dependencies enabled, then checks the assets and imports both remote-browser subpaths. The existing `verify:pack` remains a separate core-only test using `--omit=optional`.

LanguageRuntime and PythonServer still need their static package assets exposed at the configured browser URL (default `/node_modules/`). The checker verifies files on disk; the web application must expose that directory or configure a different `modules` base URL.

Playwright's package is installed, but the Chromium binary remains a separate install step.

## Vivari provider boundary

`VivariRuntime` remains an adapter that accepts an already booted VM. The host application installs and boots one `@vivari/core` provider instance. The provider is deliberately not duplicated inside this SDK, to avoid multiple kernels and preview Service Workers.

## Verification evidence

- Core-only package install: tested by `npm run verify:pack`.
- Default optional-feature install: tested by `npm run verify:runtime-dependencies`.
- Root optional asset paths: checked by `npm run check:runtime-assets`.
- Manual React/Vue starter browser evidence and the still-failing automated template assertions remain separately documented; this release does not change the supported project scope.


## Review-driven hardening

- Remote Chromium uses a package-managed egress proxy that validates HTTP requests, HTTPS CONNECT tunnels and WebSocket destinations against resolved IP addresses, then pins the connection to the validated address. Production mode cannot substitute an unchecked proxy or enable private-network access.
- Worker execution tracks pending fetch promises and response-body reads so they are not reported as completed while their results are still being consumed.
- HTTP preview requests support method, headers and string/binary bodies; emulated HTTP servers receive normalized request headers and data/end events.
- Worker filesystem writes preserve typed-array and binary data. The `path` shim includes `dirname` and preserves relative `..` segments in `join`.
- Runtime lockfile tarballs must match both the configured registry origin and the exact package/version tarball path; registry metadata is validated the same way.
- Documentation now states explicitly that the default execution engine is browser-only; Node.js is the development and optional server-side tooling host.
