# Release checklist

Browser Runtime is pre-1.0. At the last confirmed registry check on 2026-12-31, npm listed version 0.5.7, with both `latest` and `beta` pointing to 0.5.7. The current source candidate is 0.6.0; its publication has not been confirmed. The 0.6.0 browser/Vivari integration gate is pending, and the current S.TERM npm session returned `ENEEDAUTH`. A GitHub source push does not publish it or change npm dist-tags. Registry tags are mutable; verify them immediately before and after publication. An npm `E404` during publish can mean the package is not found or the authenticated account lacks permission; re-authenticate, check `npm whoami` and confirm package ownership/access before retrying.

## Project identity

For source changes and release commits, follow the existing `main`-branch workflow in [GitHub setup](../GITHUB-SETUP.md). The repository is already established; do not initialize a new repository or replace its history.

- npm package: `@gc_synapse/browser-runtime`
- Public website: https://browser-runtime-nu.vercel.app/
- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- Repository organization: [SYNAPSE-DVSPC](https://github.com/SYNAPSE-DVSPC)
- Project lead / npm author metadata: [GC (`gc-ed-ship`)](https://github.com/gc-ed-ship)
- License: MIT
- Runtime baseline: Node.js 22 or newer

## Before release

1. Confirm `npm whoami` is the account authorized to publish `@gc_synapse/browser-runtime`.
2. Check whether the target version already exists: npm view @gc_synapse/browser-runtime@0.6.0 version. If it exists, do not overwrite it or reuse the version; inspect the registry and choose a new version.
3. Confirm package metadata with `npm run check:release` and run `npm audit --audit-level=moderate`; resolve any moderate, high or critical findings before publication.
4. Run the mandatory clean-install and release gate below. Do not treat unavailable dependencies, browsers or external services as passing.
5. Review the separate non-blocking template-conformance report for the exact commit. On release-candidate commit `da7b730`, 18/19 fixtures passed. Preact alone failed: Vite reported ready and emitted an HMR update, but the preview remained blank until the 45-second assertion timeout; console errors, page errors and failed requests were empty. Record this as an unresolved fixture-specific Preact conformance failure, not a passed fixture or an established product-wide failure. See [workflow run 53091522681](https://github.com/SYNAPSE-DVSPC/browser-runtime/actions/runs/53091522681).
6. Inspect `npm pack --dry-run --json` and the actual tarball produced by `npm pack`. Confirm only intended runtime files, declarations, documentation and licenses are included.
7. Review the security boundary and all third-party licenses. The browser worker is not a hostile-code sandbox.
8. Confirm the public marketing website is deployed separately from `site/`; the website is intentionally excluded from the npm SDK tarball. See [the site hosting guide](../SITE-HOSTING.md).

## Required local release gate

Use an actively supported Node.js LTS release (22, 24 or 26 at the time of this release preparation). Install Python Playwright and Chromium for browser integration tests.

```sh
npm ci
python -m pip install -r requirements-test.txt
python -m playwright install chromium
sh scripts/setup-vivari.sh
npm run check:release
npm audit --audit-level=moderate
npm run typecheck
npm run check:runtime-assets
npm run test:release
npm run verify:pack
npm publish --dry-run --access public --tag latest
```

`test:release` is the mandatory release gate. The 0.5.9 regression suite remains included in npm test and runs independently with npm run test:regressions-059. The 0.6.0 diagnostics checks cover the sequenced journal, origin/session protocol, Vivari process output and idempotent preview Service Worker injection. It runs the core runtime, browser/IDE/language/Python/remote-browser/agent, Runtime Intelligence, public-site/preview security, Vivari adapter checks, installed asset audit and full optional-feature consumer verification. It intentionally does not make experimental template conformance a publication blocker.

The `test:templates` command runs the experimental template battery as a separate non-blocking conformance job. On release-candidate commit `da7b730`, React, Vue, Svelte, Solid, Lit, Express, Express-SQLite, Fastify, Koa, Hono, GraphQL, Socket.IO, Python, SQLite, PostgreSQL, Lua, Ruby and Prolog passed (18/19 fixtures). Preact timed out after 45 seconds with a blank preview even though Vite reported ready and emitted an HMR update; console errors, page errors and failed requests were empty. Keep this Preact result visible as unresolved; a passing bundled starter remains limited to its tested fixture and does not imply arbitrary-project compatibility.

A missing browser or runtime prerequisite in a mandatory test must be recorded as blocked, not passed.

`verify:pack` builds the SDK, validates the npm file allowlist and declarations, and installs the tarball into a clean core-only consumer fixture using `--omit=optional`. `verify:runtime-dependencies` separately installs the tarball with optional features included by default and verifies their static assets and server imports. Do not substitute tests against the repository's local `dist` directory.

GitHub Actions runs the core gate on supported Node LTS versions, the blocking browser/Vivari release gate on Node 26 and the experimental template-conformance job separately. The tag-triggered Release Validation workflow reruns the mandatory gate, records template conformance as non-blocking, checks that the tag matches `package.json`, and uploads the `.tgz` as a reviewable artifact. It intentionally does **not** publish to npm.

## Independent public website

The live marketing website is [https://browser-runtime-nu.vercel.app/](https://browser-runtime-nu.vercel.app/). Its source is a standalone static deployment rooted at `site/`. It is not distributed inside the SDK npm tarball and does not share the SDK release cadence. The production deployment is hosted on Vercel; see [the site hosting guide](../SITE-HOSTING.md) for the deployment configuration and optional alternate-host instructions.

## npm publication

After the mandatory release gate passes, both core-only and full optional-feature consumer installs are verified, the tarball is inspected, the template-test discrepancy is reviewed and the package namespace is confirmed, publish from the authorized npm maintainer account. The 0.6.0 release instruction intentionally promotes this version to npm's default `latest` dist-tag:

```sh
npm whoami --registry=https://registry.npmjs.org/
npm publish --access public --tag latest
```

This makes the new version the default for `npm install @gc_synapse/browser-runtime`. Use the `beta` tag only for a deliberately staged pre-release; do not describe a `beta` publish as a `latest` release. Publication is a deliberate maintainer action. No npm token is stored in this repository, and the CI workflow does not publish automatically. Confirm the package namespace, owner, account permission and version availability before publication. After publication, verify the exact version and dist-tags with `npm view @gc_synapse/browser-runtime dist-tags versions --json`; registry tags are mutable and must not be inferred from the source branch.

## GitHub release

After pushing the release commit to main and confirming the 0.6.0 release gate, create and push a tag matching the package version (v0.6.0). The mandatory Release Validation checks must pass and the non-blocking template report must be reviewed before creating a public GitHub Release. Attach the reviewed npm tarball and source archive only after verifying their contents.

## Source archive

Create a user-installable source ZIP from the repository root:

```sh
python3 scripts/package-source.py --output ../browser-runtime-source.zip
python3 tests/package_source.py
```

The source packager validates that `package.json`, `src/`, `ide/`, `playground/` and scripts are at the ZIP root and excludes dependencies, generated build output, Vivari downloads and caches.

## Preview and security boundary

The first-party Playground and IDE use separate local preview origins and scoped Service Workers. Vivari's VM preview Service Worker is a distinct route. Read [Security](SECURITY.md), [Remote Browser](REMOTE_BROWSER.md) and the README's stack troubleshooting notes before exposing any service beyond loopback. Local development servers are not a hosted multi-tenant offering.


### 0.6.0 release gate status (2027-01-01)

The source and Node tests pass (90 tests), `verify:pack` and the zero-vulnerability audit pass. The live Vivari browser integration is still blocked in the current S.TERM Linux container because Chromium cannot load the missing system library `libglib-2.0.so.0`; repeat `npm run test:vivari` on a host with Playwright Chromium system dependencies installed. `npm whoami` currently reports `ENEEDAUTH`, and npm registry lookup confirms `@gc_synapse/browser-runtime@0.6.0` is not published. Do not create a release tag or claim publication until both gates pass.
