# Browser Runtime 0.5.4

## Fixed

- Corrected the source ZIP layout: `package.json`, `src/`, `ide/`, `playground/`, and `scripts/` now extract directly into the project root instead of being nested under an extra `sdk/` directory.
- Added `scripts/package-source.py`, which creates a source archive from the repository root and excludes generated dependencies, build output, Vivari downloads, and caches.
- Added a packaging regression test that verifies root-level project files and rejects the nested-project layout.
- Bumped package and lockfile metadata to 0.5.4.

## Important installation note

Extract this archive into a new, clean project folder. Immediately after extraction, `package.json` must be directly inside that folder. Do not extract an older archive over the top of a folder that contains another nested `sdk/` directory and then run commands from the wrong level.

Then run:

```powershell
npm ci
npm run setup:browser
npm start
```

`npm run setup:browser` installs local Chromium once. `npm start` starts the Site/Playground, IDE, isolated preview origins, and Remote Browser service.

## Verification

The packaging-layout, preview-bridge HTTP route, surface startup, launcher preflight, and site-server tests are required checks. TypeScript compilation and live browser preview still require installed npm dependencies and a browser environment that permits local loopback navigation.
