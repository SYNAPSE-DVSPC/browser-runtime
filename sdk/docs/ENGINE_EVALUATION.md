# Engine evaluation: almostnode 0.2.14 (MIT), December 2026
Probed in Node 22 using its main-thread `createContainer()`. Not tested in a browser or in its sandbox mode.

- `createHash('sha256').update('a').digest('hex')` began 0103eba93db4; real SHA-256 begins ca978112ca1b. Its `src/shims/crypto.ts` says the hash is not cryptographically secure.
- Express installed and listened, but `GET /u/7` returned 500 (`reading 'hasSubscribers'`).
- `ViteDevServer` is its own dev server, not the `vite` package, and loads React and esbuild-wasm from CDNs.
- It replaced `process.exit` in the host script.

Decision: not adopted, because wrapping it could report wrong results as success.

## OpenContainer
Not testable on 24 Dec 2026: `npm view opencontainer` and the repository tarball both returned 404.

## Vivari (@vivari/core 1.14.2, MIT), headless Chromium, self-hosted
- Passed: correct SHA-256; `npm install express vite`; an Express route (200); Vite 8.4.5 dev server with its page rendered.
- Failed: an edit to main.js did not appear within 30 s, written from the host or inside the VM. Cause unknown.
- Needs: COOP/COEP headers; `dist/assets` served at `/assets`; `sw.js` at `/sw.js`; `/vendor` npm bundle built with the repository's `scripts/vendor-npm.mjs`.
- Before adopting: review bundled licenses (Node library, npm), and test live update, Firefox and Safari.

Harness: spikes/vivari (run `v.py` from a folder holding those files, `@vivari/core` in node_modules, `assets/`, `sw.js` and `vendor/`).

## Adapter result (`src/vivari.ts`, `tests/vivari.py`)
Passed in headless Chromium: SHA-256, exit codes, killing an infinite loop and running again, npm install, Express request, process kill, Vite preview. Still failing: Vite live update. Setting `server.watch.usePolling` made Vite restart in a loop, so do not use it.

Update: live update passes after calling `attachPreview` and moving the project out of `/`.
