# Remote Browser

The optional Remote Browser service runs Chromium on a Node.js host and exposes an authenticated WebSocket control surface. It is separate from the in-browser BrowserRuntime engine.

## Local development

Install the SDK's optional dependencies (included by a normal npm install), install the Chromium browser binary, then run the browser service and IDE using the repository scripts. The local service binds to loopback and prints a single-user development token. Connect through the IDE remote-browser control or Node agent client.

## Hosted deployment requirements

A hosted deployment must use startBrowserServer() with production mode enabled, an application-supplied asynchronous authentication callback, an explicit origin allowlist and loopback binding behind a TLS-terminating reverse proxy. Production mode requires authentication and origin controls and creates the package-managed egress proxy automatically.

The proxy validates HTTP requests, HTTPS CONNECT tunnels and WebSocket destinations using resolved IP addresses, rejects private/reserved/metadata destinations and connects to the validated address. The host must still block direct outbound paths outside the proxy and provide container/VM isolation plus CPU, memory, process, storage, concurrency and execution limits. Package session/connection limits do not replace OS quotas.

Persistent browser state contains cookies and other credentials. Use user/workspace/session-scoped storage, private volumes, appropriate encryption, retention and deletion controls. Never share a browser state file between users.

## Limits

Remote Browser is an automation surface, not a complete remote desktop product. It does not promise audio, camera/microphone, browser extensions or WebAuthn/passkey support. Page content, screenshots, console logs and network details are untrusted data for connected agents.

See docs/public/REMOTE_BROWSER.md and docs/public/SECURITY.md for production configuration and the threat model. Do not expose the local IDE server or development token directly to the public internet.
