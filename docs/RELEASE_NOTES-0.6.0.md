# Browser Runtime 0.6.0 — Preview diagnostics and durable feedback

**Source candidate date:** 2027-01-01  
**Package:** `@gc_synapse/browser-runtime@0.6.0`  
**Status:** source candidate; npm publication and release validation are not yet confirmed.

## Browser preview capture

The SDK injects a first-party diagnostic bootstrap into Browser Runtime proxied HTML before app scripts run. It observes native console methods without suppressing their original behavior, uncaught script exceptions, resource-load failures, unhandled promise rejections, CSP violations and fetch/XHR network failures. Payloads carry source URL and source locations where available, stack/details, severity, category, timestamp, event ID and session identity.

The parent/preview transport uses exact-origin messaging, iframe source validation and a session-bound handshake. Wildcard `postMessage` is not used. Event payloads are bounded, common credential patterns are redacted, and request headers/bodies are not captured.

## Vivari instrumentation and lifecycle

The Vivari preview Service Worker receives an idempotent source patch from `scripts/patch-vivari-preview.mjs`, invoked by `scripts/setup-vivari.sh`. It injects the same protocol into HTML preview documents before application scripts, so ordinary imported projects do not need the SDK's starter hook. A `data-browser-runtime-diagnostics-v1` marker avoids duplicate instrumentation.

`VivariRuntime` accepts an optional observational `onDiagnostic` callback. It reports VM attach/teardown, server-ready and port closure, preview attach/detach, process requests, stdout/stderr lines, process exit status/duration, shell lifecycle and stream/start failures. Callback failures are swallowed and never change the process result.

## Sequenced diagnostic journal

`DevLog` now assigns monotonic event sequence numbers, stores source/category/time/URL/line/column/stack/details/session metadata and supports incremental reads using `after`. Its bounded buffer explicitly reports evictions and whether a cursor has fallen behind retained history. Clearing the visible journal does not reset its sequence. The IDE diagnostics panel supports severity filters, text search, stack/details inspection and a visible eviction count.

Agent tools retain the backwards-compatible `logs` response and add `diagnostic_feed`, which returns `entries`, `nextAfter`, retained range, eviction count and truncation metadata.

## Security and coverage boundaries

Instrumentation waits for a message from the actual parent window, rejects opaque (`null`) origins, and replies only to the validated origin. It bounds payloads and applies best-effort redaction; applications should never print secrets. Strict CSP policies may block inline instrumentation. Cross-origin child frames and browser-internal diagnostics that page JavaScript cannot observe are outside the page-level coverage boundary. This is observability, not a hostile-code sandbox, full interactive debugger or profiler.

Playwright remains separate for automated browser verification. Mandatory release verification must still run the real Browser Runtime and Vivari browser integrations; missing Python Playwright or browsers is a blocked prerequisite, not a passing test.

## Validation performed during implementation

- `npm run build`: passed.
- `npm run typecheck`: passed.
- `npm test`: passed — 77/77 main runtime and diagnostics tests, 11/11 regression tests, and 3/3 npm-runner tests (91 total).
- `npm run verify:pack`: passed — 362,028-byte tarball, 76 files, clean Node and TypeScript consumer checks.
- `npm audit --audit-level=moderate`: passed — zero vulnerabilities.
- `npm run check:release`: passed for `@gc_synapse/browser-runtime@0.6.0`.
- `npm run test:vivari`: attempted with Playwright 1.65.2 and Chromium installed in an isolated Python environment, but Chromium could not start because the S.TERM Linux image is missing the system shared library `libglib-2.0.so.0`. The real-browser Vivari test remains BLOCKED by that OS prerequisite, not passed.
- `npm whoami`: returned `ENEEDAUTH`; npm publication is not possible until the authorized publisher session is re-established.

The source, unit/regression tests, type/package checks and audit are ready. The 0.6.0 release gate remains open until the real-browser Vivari test runs in a Linux environment with Chromium shared libraries, and the package is not published: `npm whoami` returned `ENEEDAUTH` and the registry does not yet contain 0.6.0.
