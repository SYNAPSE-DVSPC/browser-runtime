# Handoff: preview-origin Service Worker 404

## Root cause

The preview server on port 8081 served all files from `.vivari/preview/`. The updated fail-closed bridge correctly attempts to register `/sw.js`, but that route still depended on a second copy of the Service Worker being present in `.vivari/preview/sw.js`. The canonical pinned asset is already staged as `.vivari/sw.js` by `scripts/setup-vivari.sh`. If the duplicate was absent (for example, an older or partially completed setup), the preview origin returned 404 during Service Worker registration.

## Changes

- `ide/serve.py` resolves `/sw.js` on the preview origin from the canonical `.vivari/sw.js` first, then known staged/package/source fallback locations.
- Missing Service Worker assets return an actionable 503 with setup instructions, rather than a generic 404.
- IDE startup logs the resolved Service Worker path or a warning when no candidate exists.
- `scripts/setup-vivari.sh` now copies `dist/assets/` and `sw.js` explicitly, validates the pinned package's expected `sw.js`, and explicitly stages `preview/sw.js`.
- `tests/preview_bridge.py` covers serving from the canonical root when the preview duplicate is missing, the missing-asset diagnostic, and the existing bridge route.
- README and release troubleshooting docs describe the expected route and repair.

## Verification performed

- `python -m py_compile ide/serve.py tests/preview_bridge.py`: passed.
- `python -m unittest discover -s tests -p 'preview_bridge.py' -v`: 3/3 passed, including HTTP GET of `/sw.js`, the `Service-Worker-Allowed: /` response header, and the missing-asset 503.
- `sh -n scripts/setup-vivari.sh`: passed.
- `node --check` on relevant JavaScript was not required; no JS runtime code changed in this patch.
- Full Playwright/Vivari browser handshake was not run in this container. It must be confirmed in the user's running IDE after applying the patch.

## Apply

From the existing project root:

```powershell
git apply --check .\browser-runtime-vivari-preview-sw-fix.patch
git apply .\browser-runtime-vivari-preview-sw-fix.patch
npm run test:preview-bridge
npm run ide
```

After startup, IDE server output should print `[Vivari] Preview service worker: .vivari/sw.js` (or another resolved candidate). `http://localhost:8081/sw.js` should return HTTP 200 and `Service-Worker-Allowed: /`.
