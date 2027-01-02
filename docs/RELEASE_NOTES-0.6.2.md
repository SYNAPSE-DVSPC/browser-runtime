# Browser Runtime 0.6.2

**Release candidate date:** 2027-01-02

## Why this patch release exists

Vivari project previews can be started by a build step and a server step whose working directories differ. An application server that calculates `dist/`, `src/` or data paths from `process.cwd()` can therefore serve neither its built assets nor its SPA fallback. A missing frontend module such as `/vendor/vue.js` can leave the preview with a blank DOM.

A second failure mode makes that issue harder to diagnose: the edited TypeScript entrypoint may not be the file npm actually starts. For example, `npm start` may still execute a compiled `server/index.js` while the developer is editing `server/index.ts`.

## Changes

### Vivari working-directory and lifecycle diagnostics

- The adapter continues to launch both direct processes and interactive shells with the configured absolute project root as their initial cwd.
- Automatic diagnostics now inspect npm lifecycle scripts (`build`, `dev`, `preview`, `start` and `test`) without requiring an agent to call a diagnostic tool.
- Diagnostics report the package.json path, the declared npm script command, its initial/effective cwd, the apparent Node/TypeScript entrypoint, the resolved workspace path and whether that entrypoint exists. If a JavaScript entrypoint has a sibling TypeScript source file, the diagnostic includes that alternate path and emits a warning so an edited `.ts` file is not mistaken for the file npm executes.
- Interactive shell input is observed for straightforward command sequences such as `cd server && npm start`; the diagnostic uses the effective shell directory. It marks dynamic or ambiguous directory changes as unknown rather than inventing a path.
- Inspection is observational and workspace-bounded. Missing or malformed manifests, unsupported shell syntax and inspection failures do not block application startup. Symlink paths are not followed.

### Regression coverage

- A Node-level regression confirms `server/index.ts` is reported when the start script names it, and `server/index.js` is reported after the package script is switched—even when both files exist.
- The regression also confirms a typed `cd server && npm start` reports the server subdirectory.
- The real Vivari/Chromium test builds from the project root and starts the server from `server/`. Each ESM module resolves its `dist`, `src` and `data` paths relative to its own `import.meta.url`.
- The browser test requests `/vendor/vue.js` and checks HTTP 200, verifies the SPA index and data file, checks the actual runtime cwd and start entrypoint, and keeps a stale compiled `.js` file that would fail if executed.
- The IDE Python static server explicitly serves `.mjs` as `text/javascript`; this prevents Windows MIME databases from returning `text/plain` for Pyodide's module entrypoint. The Windows integration probes the asset's HTTP status and MIME type before starting the worker.

## Application-side fix

Browser Runtime does not rewrite arbitrary application server code. Applications should resolve filesystem roots from the module that owns each path, rather than relying on the process cwd:

```ts
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(MODULE_DIR, '..'); // adjust for this module's location
const DISTDIR = resolve(PROJECT_ROOT, 'dist');
const SRCDIR = resolve(PROJECT_ROOT, 'src');
const DATA_DIR = resolve(PROJECT_ROOT, 'data');
```

Derive these values independently in the build script and server entrypoint. The correct relative root may differ because the files live in different directories. Do not assume that a build-time cwd is preserved by `npm start`.

## Validation

The release gate requires `npm test`, TypeScript checks, package validation, and the browser-enabled `npm run test:release` path, including the real Vivari Chromium test. Report each check from the completed GitHub Actions run; a queued or blocked browser job is not a pass.

