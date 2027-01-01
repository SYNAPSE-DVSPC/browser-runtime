# DevTools and operator tooling

The IDE and first-party Playground expose validated workspace tools to people and agents. The IDE groups preview diagnostics, execution output and workspace actions in its DevTools and Agent tools surfaces. Remote Browser has a separate browser-level DevTools view for console output, page errors, network activity and page evaluation.

## Preview diagnostics

Browser Runtime and Vivari preview pages report first-party diagnostics into the owning IDE session. The bootstrap is inserted before application scripts: Browser Runtime instruments proxied HTML responses, and the Vivari preview Service Worker injects the same protocol into HTML responses (the generated Vivari Service Worker is patched by `scripts/setup-vivari.sh`). A starter-page `previewHook` remains available for non-Service-Worker hosts.

Captured signals include `console.debug/log/info/warn/error`, assertions, uncaught JavaScript exceptions, unhandled promise rejections, resource load failures, Content Security Policy violations, and failed/HTTP-error `fetch` and XMLHttpRequest calls. Browser error entries retain source URL, line/column where available, stack, category, timestamps and preview session identity. Vivari process diagnostics separately capture adapter lifecycle, server readiness/port changes, process start/exit status, bounded stdout/stderr output and stream failures. Server/VM output is not mislabeled as browser-console output.

Diagnostic messages use a versioned payload, exact parent-origin handshake, source-window checks and session matching. The bootstrap never uses wildcard `postMessage`; it bounds event size, redacts common credential patterns and does not capture request bodies or headers. Redaction is best-effort: applications should not print secrets. The in-memory diagnostic journal uses monotonic sequence numbers and a bounded retention limit; `diagnostic_feed` returns a cursor and indicates when a requested history range has been truncated or older entries were evicted. Clearing the panel does not reset the sequence counter.

Strict CSP policies can block inline instrumentation, cross-origin child frames are not automatically instrumented, and browser-internal diagnostics that the page cannot observe are outside the page-level capture boundary. Preview instrumentation is observability, not a hostile-code security boundary or a full interactive debugger/profiler. Browser automation remains an optional independent verification layer.

## Shared agent interface

The IDE exposes its active registry at `window.agent`. Inspect `window.agent.definitions` for supported schemas and invoke a tool with `window.agent.call(name, input)`. The `logs` tool remains available; use `diagnostic_feed` with its `after` sequence cursor for incremental reads and explicit `nextAfter`, `dropped` and `truncated` metadata.

The shared workspace registry includes bounded workspace tree/info, file search and reads, writes/imports, exact-literal replacement, command execution, HTTP requests to preview ports, runtime state/capability reports, logs and snapshots where supported. The IDE adds project analysis, editor diagnostics, checkpoints and Python request tools when those capabilities are active. Upload/create/delete tools are registered only when the relevant filesystem capability exists.

The Remote Browser client exposes navigation, snapshot, click, fill, evaluation, screenshot, logs and dialog controls for the authenticated browser session. connectAgent(url, token) connects a separate Node client; it is not the same session as the IDE page agent.

See docs/public/DEVTOOLS.md and docs/public/API.md for full schemas, upload limits, import modes and endpoint behavior.

## Diagnostics and safety

Tool schemas constrain supported operations, but tool output, source, terminal text, screenshots, page content and logs remain untrusted data. Browser evaluation executes JavaScript in the active page and requires appropriate authorization. Do not place credentials or private customer data in logs or reports.
