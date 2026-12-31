# DevTools and operator tooling

The IDE and first-party Playground expose validated workspace tools to people and agents. The IDE groups preview diagnostics, execution output and workspace actions in its DevTools and Agent tools surfaces. Remote Browser has a separate browser-level DevTools view for console output, page errors, network activity and page evaluation.

## Shared agent interface

The IDE exposes its active registry at window.agent. Inspect window.agent.definitions for supported schemas and invoke a tool with window.agent.call(name, input). Available tools depend on the active runtime and optional IDE capabilities.

The shared workspace registry includes bounded workspace tree/info, file search and reads, writes/imports, exact-literal replacement, command execution, HTTP requests to preview ports, runtime state/capability reports, logs and snapshots where supported. The IDE adds project analysis, editor diagnostics, checkpoints and Python request tools when those capabilities are active. Upload/create/delete tools are registered only when the relevant filesystem capability exists.

The Remote Browser client exposes navigation, snapshot, click, fill, evaluation, screenshot, logs and dialog controls for the authenticated browser session. connectAgent(url, token) connects a separate Node client; it is not the same session as the IDE page agent.

See docs/public/DEVTOOLS.md and docs/public/API.md for full schemas, upload limits, import modes and endpoint behavior.

## Diagnostics and safety

IDE preview console capture depends on page instrumentation and is not universal for arbitrary applications. Remote Browser DevTools has separate browser-level console/network instrumentation. Neither surface provides a full interactive debugger or profiler.

Tool schemas constrain supported operations, but tool output, source, terminal text, screenshots, page content and logs remain untrusted data. Browser evaluation executes JavaScript in the active page and requires appropriate authorization. Do not place credentials or private customer data in logs or reports.
