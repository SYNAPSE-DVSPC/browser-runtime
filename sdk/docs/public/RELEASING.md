# Release checklist

This repository is pre-1.0. Do not use `1.0.0` as a release target until the public API and runtime capability contract have proven stable.

## Before cutting a version

The current source target is `0.5.3`; that version string does not imply that it has been published to npm.

1. Confirm the canonical repository URL and add the exact URL to the `repository` and `homepage` fields in `package.json`. Do not guess these metadata values.
2. Confirm that the npm package name `browser-runtime` is available and that the publishing account owns it: `npm view browser-runtime name` and `npm whoami`.
3. Check whether the current `0.5.3` version has already been published. If it has, increment the patch version for a backward-compatible fix release or the minor version for pre-1.0 public API additions/changes. Keep `package-lock.json` in sync (`npm install --package-lock-only`).
4. Review the public documentation and security limitations. The worker runtime is not a hostile-code sandbox. Do not enable the remote browser for untrusted multi-tenant traffic without the external egress and provider isolation described in `REMOTE_BROWSER.md` and `SECURITY.md`.

## Required local release gate

Use Node.js 20 or newer. Install Python Playwright and Chromium for the browser integration tests.

```sh
npm ci
python -m pip install -r requirements-test.txt
python -m playwright install chromium
sh scripts/setup-vivari.sh
npm run typecheck
npm run test:all
npm run verify:pack
npm publish --dry-run --access public
```

`test:all` includes the core runtime, browser/IDE/language/Python/remote-browser/agent integration tests, templates, Runtime Intelligence fixtures, the allowlisted public-site/preview security tests and Vivari adapter tests. The browser test must execute in CI; a missing browser is a failure, not a pass.

`verify:pack` creates the npm tarball, checks the public file allowlist and TypeScript declarations, installs the tarball into a clean consumer fixture, and runs import/runtime smoke checks. Do not replace this with testing only against the repository's local `dist` directory.

## Publishing

Only after all release gates pass and the tarball contents have been reviewed:

```sh
npm publish --access public
```

Publishing is intentionally not automated by this repository's CI workflow. Keep npm credentials out of source files and CI logs. Do not publish the remote browser as a secure multi-tenant offering merely because the npm package itself passes the release checks.


### Preview origins

The first-party public-site/playground helper (`npm run site`) uses a separate local preview origin (default port 4174) and serves its scoped worker at `/browser-runtime-preview-sw.js`. It intentionally exposes only allowlisted public assets and preview bridge routes; it does not serve the repository root.

The optional Vivari IDE preview server on port 8081 serves the Vivari Service Worker at `/sw.js`. `ide/serve.py` resolves this from `.vivari/sw.js` first, then supported Vivari package/source fallback locations, so it does not require a duplicate copy in `.vivari/preview/`. If `GET http://localhost:8081/sw.js` returns 503, rerun `sh scripts/setup-vivari.sh` from the repository root and restart `npm run ide`. The response includes the expected remediation. The endpoint must return JavaScript with `Service-Worker-Allowed: /` before the preview bridge can register.


### Local stack readiness and preview troubleshooting

`npm start` preflights the Site, Playground preview, IDE, IDE preview, and Remote Browser ports. It then checks the real HTTP endpoints for the Playground bundle, IDE Browser JSON config, and first-party preview bridge assets. If a port is already occupied, stop the older local server and rerun the command; do not assume a TCP listener belongs to this project run. For a first-party preview, the IDE preview origin must serve `/__browser-runtime-setup.html` and `/browser-runtime-preview-sw.js` with HTTP 200 and `Service-Worker-Allowed: /`. Vivari's `/__vv-bridge.html` and `/sw.js` are separate VM preview assets.
