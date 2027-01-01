# Public Browser Runtime workspace

The public workspace is available at `/workspace/`. It is a browser-first starter experience built with the published `@gc_synapse/browser-runtime` package, Monaco Editor and xterm.js.

## Included

- React and Vanilla starter projects.
- File explorer, Monaco code editor, xterm terminal surface and live preview.
- Import files or folders, create files, download the current file, and save workspace state in the current browser.
- Run and stop the sample project inside the Browser Runtime worker.
- Desktop multi-pane layout and dedicated Files, Code, Preview and Terminal screens on narrow mobile displays.

## Runtime and data boundary

This public interface uses Browser Runtime's browser worker. It does not start customer code on the marketing site's server and does not provide a full Node.js installation, general-purpose operating-system shell, cloud workspace, or multi-user collaboration service. The xterm view is a terminal interface to the runtime's bounded command operations; it is not a remote shell into the hosting server.

Project files and saved runtime state remain in the current browser and origin. They are not uploaded to an account or shared by copying the workspace URL. Importing a file writes it to that local browser workspace. Clearing browser site data can remove it. Package installation retrieves packages from the public npm registry.

The preview uses a sandboxed iframe with a restrictive content security policy. External scripts, network requests and form submissions are not enabled in the preview. Projects that depend on unsupported Node APIs, native addons, unrestricted network access, or a full operating-system environment need a separately isolated VM/container runtime instead.

Project code runs in the current browser; this page does not execute customer projects on the website host or provide a hosted shared shell. Treat imported projects as code you trust. A browser worker is not equivalent to an isolated remote virtual machine.

## Build

From the repository root with Node.js 22 or newer:

```bash
npm ci
npm run build:site
```

The production output is `build/site/`. The build bundles the workspace entry point, includes Monaco and xterm assets, strips source maps, and copies only the compiled workspace into the public output. The workspace source tree, lockfile and package metadata are not copied into `build/site/`.

## Deploy to Vercel

Use the repository root as the project root. `vercel.json` defines `npm run build:site`, the `build/site` output directory, and the workspace-specific content security policy. No serverless function or runtime secret is required for this browser-only version.

## Deploy to Render Web Service

Use the repository root. Set the build command to `npm run build:site` and the start command to `node scripts/serve-production.mjs`. The server binds to `0.0.0.0` and the platform-provided `PORT`, and it serves only the curated `build/site` output. The `HOST` variable can be overridden when needed.
