# Remote browser

The remote browser runs Chromium on a Node.js host and exposes control over an authenticated WebSocket. The browser context is isolated per authenticated connection. Service workers are disabled, and browser HTTP(S)/WebSocket traffic is routed through the package-managed egress proxy.

## Local development

Install the optional peers and Chromium:

```sh
npm install playwright ws
npx playwright install chromium
npm run browser
```

The local server binds to `127.0.0.1` and prints a single-user development token. Connect from the IDE with `remoteBrowser(element, { url, token })` or from Node with `connectAgent(url, token)`.

## Hosted deployment

Hosted deployments must use `startBrowserServer()` with:

- `production: true`;
- an asynchronous `authenticate(token, request)` callback that validates a short-lived platform-issued credential and returns `{ userId, workspaceId, sessionId }`;
- an explicit `origins` allowlist;
- the package-managed egress proxy (created automatically by `startBrowserServer`) which validates each HTTP request, HTTPS CONNECT tunnel and WebSocket destination before opening a connection;
- loopback binding behind a TLS-terminating reverse proxy;
- explicit CPU, memory, process, session, storage and execution limits supplied by the host/container platform;
- authentication failure throttling (`maxAuthFailuresPerAddress` and `authFailureWindowMs`) plus equivalent rate limits at the trusted authentication gateway.

Production mode refuses to start without the authentication callback and origin allowlist; the package-managed egress proxy starts automatically. It also refuses `allowPrivate: true` and non-loopback binding.

```js
import { startBrowserServer } from 'browser-runtime/browser-server';

const server = await startBrowserServer({
  production: true,
  host: '127.0.0.1',
  port: 8090,
  origins: ['https://app.example.com'],
  authenticate: async (token, request) => {
    // Verify signature, expiry, audience, user and workspace with your auth service.
    // Return null for an invalid or expired token.
    return verifyPlatformBrowserToken(token, request);
  },
  maxSessions: 4,
  maxConnections: 16,
  maxPendingCommands: 32,
  maxAuthFailuresPerAddress: 10,
  authFailureWindowMs: 60_000,
});
```

The authentication callback receives an `AbortSignal` and should stop its own verification work when aborted. The server aborts authentication when the socket closes or the authentication deadline expires. The callback must return a unique session ID for each browser session. The server rate-limits failed authentication attempts by the socket's remote address; behind a reverse proxy this may identify the proxy rather than the original client, so enforce user/IP throttling in the trusted gateway too. Do not trust user/workspace IDs supplied separately by the client. Keep the server behind a TLS reverse proxy and do not expose its loopback service directly.

## Network security boundary

The remote browser uses a package-managed loopback HTTP proxy. Each ordinary HTTP request, HTTPS CONNECT tunnel and WebSocket upgrade is resolved and checked independently; the proxy rejects private, loopback, link-local, metadata and other non-public destinations, then connects to the exact IP address it validated. Redirects therefore pass through the same check as fresh connections, and the browser's loopback traffic is routed through the proxy rather than using Chromium's implicit loopback bypass. QUIC is disabled and WebRTC is restricted to proxied UDP to reduce direct-egress paths. Keep the browser process inside a host/container network policy that denies direct outbound traffic not routed through the proxy. The proxy is the browser's application-layer egress control, not a substitute for host firewalling or OS isolation.

## Browser state

The old shared `stateFile` option is rejected because it could share login state across users. Use `stateDir` only when you intentionally need persistence. State files are namespaced by the authenticated user, workspace and session identity. The implementation applies restrictive directory/file permissions where supported. They contain cookies and other credentials: use a private volume, encryption at rest where required, retention limits and deletion controls. A session ID intended to persist saved state must be stable only for that same authenticated session; do not reuse it across different users.

## Remaining constraints

- This server is not a complete remote desktop product.
- No audio, camera/microphone, extensions or WebAuthn/passkey support is promised.
- Browser-level request interception is not the network security boundary. Enforce a host/container egress policy as well; this package does not provide OS-level network isolation.
- This package does not itself provide container CPU/memory/process enforcement.
- Treat page content, logs, screenshots and browser evaluations as untrusted data for any connected agent.

See [the complete security model](SECURITY.md) for the required network and sandbox boundaries.
