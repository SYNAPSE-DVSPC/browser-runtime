# Release checklist

Browser Runtime is pre-1.0. Version **0.5.6** is the current source release candidate. Publishing to GitHub or creating a source archive does not publish the npm package.

## Project identity

For the first upload to the organization repository, follow [GitHub setup](../GITHUB-SETUP.md); the intended branch is `main`.

- npm package: `browser-runtime`
- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- Repository organization: [SYNAPSE-DVSPC](https://github.com/SYNAPSE-DVSPC)
- Project lead / npm author metadata: [GC (`gc-ed-ship`)](https://github.com/gc-ed-ship)
- License: MIT
- Runtime baseline: Node.js 22 or newer

## Before release

1. Confirm `npm whoami` is the account authorized to publish `browser-runtime`.
2. Check whether the exact version already exists: `npm view browser-runtime@0.5.6 version`. If it exists, do not overwrite it; select a new version and update `package.json`, `package-lock.json`, release notes and tag together.
3. Confirm package metadata with `npm run check:release`.
4. Run the complete clean-install and test gate below. Do not treat unavailable dependencies, browsers or external services as passing.
5. Inspect `npm pack --dry-run --json` and the actual tarball produced by `npm pack`. Confirm only intended runtime files, declarations, documentation and licenses are included.
6. Review the security boundary and all third-party licenses. The browser worker is not a hostile-code sandbox.

## Required local release gate

Use an actively supported Node.js LTS release (22, 24 or 26 at the time of this release preparation). Install Python Playwright and Chromium for browser integration tests.

```sh
npm ci
python -m pip install -r requirements-test.txt
python -m playwright install chromium
sh scripts/setup-vivari.sh
npm run check:release
npm run typecheck
npm run test:all
npm run verify:pack
npm publish --dry-run --access public
```

`test:all` includes core runtime tests, browser/IDE/language/Python/remote-browser/agent tests, templates, Runtime Intelligence fixtures, public-site/preview security tests and Vivari adapter tests. A missing browser or runtime prerequisite must be recorded as blocked, not passed.

`verify:pack` builds the SDK, validates the npm file allowlist and declarations, installs the tarball into a clean consumer fixture and runs import/runtime smoke checks. Do not substitute tests against the repository's local `dist` directory.

GitHub Actions runs the core gate on supported Node LTS versions and the browser/Vivari integration gate on Node 26. The tag-triggered Release Validation workflow reruns the complete gate, checks that the tag matches `package.json`, and uploads the `.tgz` as a reviewable artifact. It intentionally does **not** publish to npm.

## npm publication

Only after every gate passes and the tarball has been inspected, publish from the authorized npm maintainer account:

```sh
npm publish --access public
```

Publication is a deliberate maintainer action. No npm token is stored in this repository, and the CI workflow does not publish automatically. Confirm the npm package namespace and ownership before the first publication.

## GitHub release

After pushing the release commit to `main`, create and push a tag matching the package version (`v0.5.6`). The Release Validation workflow must pass before creating a public GitHub Release. Attach the reviewed npm tarball and source archive only after verifying their contents.

## Source archive

Create a user-installable source ZIP from the repository root:

```sh
python3 scripts/package-source.py --output ../browser-runtime-source.zip
python3 tests/package_source.py
```

The source packager validates that `package.json`, `src/`, `ide/`, `playground/` and scripts are at the ZIP root and excludes dependencies, generated build output, Vivari downloads and caches.

## Preview and security boundary

The first-party Playground and IDE use separate local preview origins and scoped Service Workers. Vivari's VM preview Service Worker is a distinct route. Read [Security](SECURITY.md), [Remote Browser](REMOTE_BROWSER.md) and the README's stack troubleshooting notes before exposing any service beyond loopback. Local development servers are not a hosted multi-tenant offering.
