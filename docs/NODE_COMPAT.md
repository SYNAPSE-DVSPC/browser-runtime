# Node.js compatibility

The default BrowserRuntime engine is browser-only. It requires browser Worker and web-platform APIs; it is not a Node.js process runner. Node.js 22 or newer is used for development, builds and the optional server-side Remote Browser service.

Inside the browser worker, the SDK emulates a deliberately limited subset of Node-like APIs. This compatibility layer is not equivalent to Node.js and does not imply arbitrary npm packages, native modules or framework toolchains will work.

| API | Current boundary |
|---|---|
| CommonJS, ESM and compiled TypeScript/JSX | Partial; supported by the SDK transform pipeline |
| process | Partial: argv, env, cwd, exit, exitCode, nextTick and stdout/stderr writes |
| fs | Partial virtual filesystem: selected sync and promise-based read/write/list/create operations |
| path | Partial helpers; not a complete Node path implementation |
| http | In-worker HTTP server and preview with bounded request/response semantics |
| events, stream, buffer, util and related packages | Package adapters may supply selected APIs; compatibility is package-specific |
| https, net, dgram, os, child_process, worker_threads and native addons | Not provided by the default BrowserRuntime worker |
| crypto | Partial browser-compatible primitives; not a replacement for Node's full crypto module |

Worker processes receive a start-time filesystem snapshot. They do not automatically observe arbitrary live workspace edits by other processes. Conflicting writes are reported rather than silently overwriting changed workspace files.

Use VivariRuntime or another suitable process provider when a project requires a real shell, native dependencies, full package-manager behavior, OS processes or broader server-framework compatibility. The VM/container provider—not this compatibility shim—must supply the OS isolation boundary.

See docs/public/NODE_COMPAT.md and docs/public/API.md. Support is established by conformance evidence for a concrete project fixture, not by API names alone.
