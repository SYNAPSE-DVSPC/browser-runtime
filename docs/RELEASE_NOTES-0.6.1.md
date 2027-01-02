# Browser Runtime 0.6.1

**Release candidate date:** 2027-01-02

## Why this patch release exists

The 0.6.0 diagnostics and runtime work exposed four regression classes during external review: credentials could reach diagnostic consumers, the exported starter hook dropped startup errors and accepted an untrusted parent handshake, cursor paging could skip older retained events, and WorkerJsEngine request objects were not async iterable.

## Changes

### Diagnostic confidentiality
- Added a shared redactor for common labelled credential values in free-form messages and structured diagnostic values.
- Recursively sanitize nested object/array details without invoking getters or serializing circular references.
- Apply the sanitizer at DevLog.add() and at the Vivari diagnostic callback boundary, in addition to sanitizing page-side diagnostics before they are relayed to the parent.
- This is best-effort redaction, not secret detection. Arbitrary unlabelled values and standalone opaque tokens may remain visible. Applications must not log secrets.

### Starter preview hook
- Added previewHookForParent(exactOrigin) for hosts that can provide a trusted, exact HTTP(S) parent origin.
- The generated hook requires the actual parent window, configured origin, protocol version and valid session before it accepts the handshake.
- Startup console/error/rejection events are buffered in FIFO order (up to 100 events) and flushed after the accepted handshake; additional drops are counted and reported.
- Kept previewHook as a safe, inert compatibility export. Consumers that need relaying must migrate to previewHookForParent(...) and provide their trusted host origin.

### Diagnostic feed pagination
- diagnostic_feed returns oldest unread entries first so callers can advance after using nextAfter without losing earlier records.
- truncated indicates that history after the supplied cursor has been evicted. A further page being available does not mean the result is truncated.
- Existing logs reads remain newest-first.

### Async request bodies
- BrowserRuntime.request() accepts synchronous or asynchronous iterables of string/Uint8Array chunks, capped at 16 MiB.
- The WorkerJsEngine request object supports for await (const chunk of req) while retaining existing data/end listener support.
- Multi-chunk, empty and JSON request-body regressions are covered.

## Validation scope

The release candidate includes Node regressions for the four review findings and a real-Chromium test for the exported preview hook and request body behavior. Browser automation is a required part of the GitHub browser integration job, which installs Chromium and its system dependencies. This local S.TERM environment cannot launch Chromium because its base image lacks the required system libraries and does not grant package-install privileges.

The external review did not run the full IDE or Vivari diagnostics end-to-end. The local tests include existing Vivari Service Worker unit coverage and a new unit-level Vivari callback-redaction test, but those do not constitute full IDE or full Vivari browser verification. Report those broader checks only if the corresponding CI job has actually completed successfully.
