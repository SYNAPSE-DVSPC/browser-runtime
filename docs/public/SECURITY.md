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

Production mode requires an application-supplied per-session `authenticate()` callback, an explicit origin allowlist, and loopback binding behind a TLS-terminating reverse proxy. `startBrowserServer()` creates a package-managed loopback egress proxy automatically. It validates each HTTP request, HTTPS CONNECT tunnel and WebSocket upgrade using resolved IP addresses, rejects private/reserved/metadata destinations, and connects to the IP it validated so redirects and DNS changes cannot move an approved hostname to a private address.

The package-managed proxy is the browser's application-layer egress boundary, not an OS sandbox. Production hosts must also enforce outbound network policy so Chromium cannot make direct connections around the proxy, and must isolate the browser process/container and enforce CPU, memory, process and execution limits. Service workers are disabled in the browser context.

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
- The remote browser must not be exposed to untrusted multi-tenant workloads unless the authentication gateway, package-managed egress proxy, host-level outbound network policy and container/VM isolation controls are deployed and verified.


## Local IDE upload endpoint

The IDE upload API is enabled only by the local development server in `ide/serve.py`, which binds to `127.0.0.1`. It issues a per-server token to the same-origin IDE page and enforces per-file, total-size, file-count, path-traversal, ZIP expansion and queued-job limits. The endpoint writes through the browser page's active Vivari runtime bridge; it does not write to arbitrary host paths. Do not expose the local development server to a network or public reverse proxy without adding authenticated user/workspace authorization, CSRF/origin enforcement, rate limiting and audit logging. Treat uploaded source and assets as untrusted input.
