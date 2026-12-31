# Release checklist

Browser Runtime is pre-1.0. At the last registry check on 2026-12-31, npm listed version 0.5.7, with both latest and beta dist-tags pointing to 0.5.7. The repository source/package version is 0.5.8, committed to main but not yet published at that check. Registry tags are mutable; verify them again immediately before and after publication. Publishing to GitHub or creating a source archive does not publish the npm package.

## Project identity

For source changes and release commits, follow the existing `main`-branch workflow in [GitHub setup](../GITHUB-SETUP.md). The repository is already established; do not initialize a new repository or replace its history.

- npm package: `@gc_synapse/browser-runtime`
- Public website: https://browser-runtime.udoedimek3.workers.dev/
- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- Repository organization: [SYNAPSE-DVSPC](https://github.com/SYNAPSE-DVSPC)
- Project lead / npm author metadata: [GC (`gc-ed-ship`)](https://github.com/gc-ed-ship)
- License: MIT
- Runtime baseline: Node.js 22 or newer

## Before release

1. Confirm `npm whoami` is the account authorized to publish `@gc_synapse/browser-runtime`.
2. Check whether the target version already exists: npm view @gc_synapse/browser-runtime@0.5.8 version. If it exists, do not overwrite it or reuse the version; inspect the registry and choose a new version.
3. Confirm package metadata with `npm run check:release` and run `npm audit --audit-level=moderate`; resolve any moderate, high or critical findings before publication.
4. Run the mandatory clean-install and release gate below. Do not treat unavailable dependencies, browsers or external services as passing.
5. Review the separate template-conformance report. The bundled React/Vue Browser Runtime IDE starters were manually confirmed in a real browser on 2026-12-27; the automated preview assertions remain discrepant and non-blocking. Do not misstate either result.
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
npm publish --dry-run --access public --tag beta
```

`test:release` is the mandatory release gate. It runs the core runtime, browser/IDE/language/Python/remote-browser/agent, Runtime Intelligence, public-site/preview security, Vivari adapter checks, installed asset audit and full optional-feature consumer verification. It intentionally does not make experimental template conformance a publication blocker.

`test:templates` still runs the full template battery and remains visible in CI as a separate non-blocking conformance job. The bundled React and Vue starters in Browser Runtime mode were manually confirmed to render and respond in a real browser. The automated Chromium template harness still reports preview failures for those cases, so this is tracked as a harness discrepancy—not a confirmed product failure. Manual evidence is limited to the bundled fixtures, not arbitrary React/Vue applications.

A missing browser or runtime prerequisite in a mandatory test must be recorded as blocked, not passed.

`verify:pack` builds the SDK, validates the npm file allowlist and declarations, and installs the tarball into a clean core-only consumer fixture using `--omit=optional`. `verify:runtime-dependencies` separately installs the tarball with optional features included by default and verifies their static assets and server imports. Do not substitute tests against the repository's local `dist` directory.

GitHub Actions runs the core gate on supported Node LTS versions, the blocking browser/Vivari release gate on Node 26 and the experimental template-conformance job separately. The tag-triggered Release Validation workflow reruns the mandatory gate, records template conformance as non-blocking, checks that the tag matches `package.json`, and uploads the `.tgz` as a reviewable artifact. It intentionally does **not** publish to npm.

## Independent public website

The live marketing website is [https://browser-runtime.udoedimek3.workers.dev/](https://browser-runtime.udoedimek3.workers.dev/). Its source is a standalone static deployment rooted at `site/`. It is not distributed inside the SDK npm tarball and does not share the SDK release cadence. See [the hosting guide](../SITE-HOSTING.md) for the free Cloudflare Pages deployment configuration.

## npm publication

After the mandatory release gate passes, both core-only and full optional-feature consumer installs are verified, the tarball is inspected, the template-test discrepancy is reviewed and the package namespace is confirmed, publish from the authorized npm maintainer account. Publish under the `beta` dist-tag so it does not become the default `latest` release:

```sh
npm publish --access public --tag beta
```

Consumers install this pre-1.0 candidate with `npm install @gc_synapse/browser-runtime@beta`. Publication is a deliberate maintainer action. No npm token is stored in this repository, and the CI workflow does not publish automatically. Confirm the package namespace, owner and version availability before publication. After publication, verify the exact version and both npm dist-tags with `npm view @gc_synapse/browser-runtime dist-tags versions --json`; registry tags are mutable and must not be inferred from the source branch.

## GitHub release

After pushing the release commit to main, create and push a tag matching the package version (v0.5.8). The mandatory Release Validation checks must pass and the non-blocking template report must be reviewed before creating a public GitHub Release. Attach the reviewed npm tarball and source archive only after verifying their contents.

## Source archive

Create a user-installable source ZIP from the repository root:

```sh
python3 scripts/package-source.py --output ../browser-runtime-source.zip
python3 tests/package_source.py
```

The source packager validates that `package.json`, `src/`, `ide/`, `playground/` and scripts are at the ZIP root and excludes dependencies, generated build output, Vivari downloads and caches.

## Preview and security boundary

The first-party Playground and IDE use separate local preview origins and scoped Service Workers. Vivari's VM preview Service Worker is a distinct route. Read [Security](SECURITY.md), [Remote Browser](REMOTE_BROWSER.md) and the README's stack troubleshooting notes before exposing any service beyond loopback. Local development servers are not a hosted multi-tenant offering.
