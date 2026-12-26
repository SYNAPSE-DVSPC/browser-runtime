# Browser Runtime 0.5.3

## Fixed

- Corrected the IDE preview server's Browser Runtime setup route so `/__browser-runtime-setup.html` is served instead of falling through to a 404.
- Added regression tests for the first-party preview bridge document and Service Worker on the actual IDE preview origin.
- Made the IDE preview test server allocate a real ephemeral port when passed port `0`.
- Hardened `npm start` with preflight checks for all five listener ports and HTTP readiness validation for the configured surface endpoints.
- Improved Browser UI API diagnostics when a wrong or stale server responds with HTML rather than JSON.
- Made local preview CSP and parent-origin validation support configured non-default ports.

## Verification

Targeted preview, surface startup, site server, IDE UI, IDE API, Python compile and JavaScript syntax checks pass. A full `npm run build` and a live Chromium/browser preview still need to be run on a machine with npm dependencies installed and Playwright Chromium available.
