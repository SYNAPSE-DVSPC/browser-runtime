# Preview Service Worker Windows line-ending test fix

## Finding
The preview Service Worker route was returning HTTP 200 and the expected file. The regression test failed only because the test wrote its fixture through Python text mode on Windows, which converts `\n` to `\r\n`, while its expected in-memory string retained `\n`.

## Change
`tests/preview_bridge.py` now normalizes CRLF to LF on both the HTTP response and expected fixture before comparing. The test still checks the exact logical contents, status 200, `Service-Worker-Allowed: /`, and JavaScript content type. No production server behavior was weakened or changed.

## Verification
- `python -m py_compile tests/preview_bridge.py` — passed.
- `python tests/preview_bridge.py` — 3 tests passed on this environment.
- The fixture-missing diagnostic test and bridge fail-closed test remain intact.

## Apply
From the repository root:

```powershell
git apply --check .\browser-runtime-preview-bridge-windows-newlines.patch
git apply .\browser-runtime-preview-bridge-windows-newlines.patch
python tests/preview_bridge.py
```
