# Security model and deployment boundary

`browser-runtime` contains development execution adapters. It is not, by itself, a hardened multi-tenant sandbox for hostile or mutually untrusted code.

## Execution backends

| Component | Security boundary | Appropriate use |
|---|---|---|
| `BrowserRuntime` / `WorkerJsEngine` | Browser worker and same-origin security model; no OS process, CPU, memory or network isolation | Trusted development preview code in a dedicated origin |
| `LanguageRuntime` | Browser worker with WASM execution; resource ceilings are application-level, not OS quotas | Lightweight language/database previews |
| `PythonServer` | Browser worker running Pyodide; request bridge, no native sockets or threads | Development web-framework preview |
| `VivariRuntime` | Isolation supplied by the configured Vivari VM/provider | Development shell and framework execution in a dedicated VM |
| Remote browser | Authenticated Playwright session plus a separately enforced network egress boundary | Controlled browser automation when deployed with the controls below |

Do not execute untrusted customer projects in a browser origin that contains application cookies, credentials, local storage or other sensitive state. A dedicated origin and restrictive CSP reduce exposure; they do not turn a worker into a hostile-code sandbox.

## Hosted remote browser requirements

Production mode requires an application-supplied per-session `authenticate()` callback, an explicit origin allowlist, a network-enforcing `egressProxy`, and loopback binding behind a TLS-terminating reverse proxy. The egress proxy must block loopback, private, link-local, reserved and cloud-metadata destinations; resolve and validate destination addresses; revalidate redirects; restrict WebSocket egress; and prevent direct network bypass.

The in-process Playwright route is defense in depth. It is not the SSRF boundary. Service workers are blocked while request interception is enabled, but the external network boundary remains mandatory.

Use one isolated container/VM per trust boundary and enforce CPU, memory, process, storage, concurrency and execution-time limits outside this package. `maxSessions`, `maxConnections`, `maxPendingCommands` and `maxPagesPerSession` are application limits, not substitutes for operating-system quotas.

## Browser state and credentials

The previous shared `stateFile` option is rejected. `stateDir` stores session-specific Playwright storage state under a hash of user, workspace and session identity. The implementation requests restrictive directory/file permissions, but operators must still use private volumes, encryption at rest, retention rules, backup controls and deletion procedures appropriate to their environment. These files contain session cookies and must be treated as credentials.

## Agent and page content

Browser pages, console logs, network details, screenshots and file contents are untrusted input. Agent integrations must treat page content as data, not instructions. The browser `evaluate` command intentionally executes JavaScript in the active page and should be authorized accordingly.

## Known limitations

- Browser workers do not provide hostile-code isolation or hard CPU/memory/network quotas.
- The Vivari path guard applies to adapter file operations, not arbitrary shell commands. The VM must provide the actual filesystem boundary.
- WASM runtime state and database state are not included in `BrowserRuntime` snapshots.
- Remote browser CPU, memory and process enforcement is delegated to the hosting platform.
- The remote browser must not be exposed to untrusted multi-tenant workloads unless the external authentication, network egress and sandbox controls are deployed and verified.


## Local IDE upload endpoint

The IDE upload API is enabled only by the local development server in `ide/serve.py`, which binds to `127.0.0.1`. It issues a per-server token to the same-origin IDE page and enforces per-file, total-size, file-count, path-traversal, ZIP expansion and queued-job limits. The endpoint writes through the browser page's active Vivari runtime bridge; it does not write to arbitrary host paths. Do not expose the local development server to a network or public reverse proxy without adding authenticated user/workspace authorization, CSRF/origin enforcement, rate limiting and audit logging. Treat uploaded source and assets as untrusted input.
