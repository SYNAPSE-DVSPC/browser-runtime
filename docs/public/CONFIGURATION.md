# External project configuration

Browser Runtime reads project configuration as **inert data**. Loading a configuration file never evaluates JavaScript, installs packages, executes commands, provisions infrastructure, or deploys an application.

## Supported files

Discovery checks these files in priority order:

1. `.synapse/project.yml`
2. `.synapse/project.yaml`
3. `browser-runtime.config.yaml`
4. `browser-runtime.config.yml`
5. `browser-runtime.config.json`

Only the first matching project configuration is selected. Additional matching files are reported as lower-priority files and are not merged implicitly. An explicit `configFile` can select a different project-relative file.

`package.json` is read separately for the project name and lifecycle script fallbacks. Executable JavaScript configuration files are deliberately not loaded.

## Configuration example

```yaml
schema: synapse/v1

project:
  name: storefront
  framework: auto
  language: auto

runtime:
  provider: auto
  environment: node
  version: "22"
  packageManager: auto

commands:
  install: npm install
  dev: npm run dev
  build: npm run build
  start: npm run start
  test: npm test

preview:
  mode: development
  host: 0.0.0.0
  port: 4173
  route: /
  healthcheck:
    path: /
    timeout: 120000

production:
  mode: build-and-start
  build: npm run build
  start: npm run start
  output: dist

deployment:
  enabled: false
  provider: render
  target: web-service
  build:
    command: npm run build
    output: dist
  start:
    command: npm run start
  healthcheck:
    path: /
    timeout: 60000
  scaling:
    minInstances: 1
    maxInstances: 3

environment:
  required:
    - DATABASE_URL
  secrets:
    DATABASE_URL: secret://project/database-url

verification:
  build: true
  startup: true
  browserMount: true
  consoleErrors: true
  routes:
    - /
    - /dashboard
```

The `synapse/v1` schema is accepted as an external project contract. The SDK also accepts `browser-runtime/v1`.

## Resolver API

```ts
import { BrowserRuntime } from '@gc_synapse/browser-runtime';

const runtime = await BrowserRuntime.create({ workspaceId: 'storefront' });

// Reads .synapse/project.yml or browser-runtime.config.*
// and returns a normalized, validated plan.
const plan = await runtime.resolveConfig();

console.log(plan.commands.dev);
console.log(plan.preview.port);
console.log(plan.provenance);
```

The returned plan includes:

- Project identity, detected framework and language.
- Runtime provider, environment, version, package manager and requested capabilities.
- Install, development, build, start and test commands.
- Preview mode, port, route and health-check settings.
- Production output and launch settings.
- Deployment target, build/start, health-check and scaling metadata.
- Required environment variable names and secret references.
- Verification expectations.
- Source files, field provenance and non-fatal discovery warnings.

API-provided configuration can be supplied explicitly:

```ts
const plan = await runtime.resolveConfig({
  config: {
    commands: { dev: 'npm run dev:browser' },
  },
  overrides: {
    preview: { port: 4173 },
  },
});
```

Precedence is: API overrides, explicit API configuration, selected project configuration, package scripts, static project detection, and defaults. Explicit project values are not silently replaced by detected values.

## HMR API

Browser Runtime exposes a framework-neutral HMR coordinator:

```ts
const hmr = runtime.createHMR({ debounceMs: 160 });

const off = hmr.subscribe(change => {
  console.log(change.kind, change.changes, change.affectedModules);
});

// Connect a MessagePort to a preview-side HMR client.
const disconnect = hmr.connect(port);

// On teardown:
disconnect();
off();
hmr.close();
```

The coordinator watches workspace mutations, debounces changes, tracks relative module imports and computes reverse dependency impact. Its versioned transport is `browser-runtime/hmr`.

Built-in stylesheet HMR replaces matching linked CSS assets. JavaScript and TypeScript changes trigger a full reload unless a registered `HMRAdapter` returns `true`. An adapter must return true only after it has actually applied the update and kept the preview consistent. This release does not claim built-in React Fast Refresh, Vue HMR, or Svelte HMR adapters.

BrowserRuntime-owned HMR managers are closed when their runtime is disposed. The first-party Browser Runtime IDE uses a scoped MessagePort bridge for its isolated preview and falls back to a full reload when no safe in-place update is available.

## Executing the resolved plan

The resolver only reads and validates configuration. To execute the plan, create a lifecycle controller with a compatible process/preview provider:

```ts
import { BrowserRuntime, createRuntimeLifecycle } from '@gc_synapse/browser-runtime';

const runtime = await BrowserRuntime.create({ workspaceId: 'storefront' });
const plan = await runtime.resolveConfig();
const lifecycle = createRuntimeLifecycle(runtime, plan);

const install = await lifecycle.install();
if (install.status !== 'completed') throw new Error(install.stderr);

const preview = await lifecycle.start('development');
console.log(preview.url, lifecycle.state.phase);
preview.process.stdout.subscribe(chunk => console.log(chunk));

await preview.stop();
await lifecycle.dispose();
await runtime.dispose();
```

Available operations are `install()`, `build()`, `test()`, `start('development')`, `start('production', { build: true })`, `stop()`, and `restart()`. Starting can optionally run installation first with `{ install: true }`. It waits for the configured port, retries the health check, and checks the configured verification routes before reporting `ready`. A successful build also checks that the configured `production.output` (or deployment build output) contains files when the provider exposes `list()`; an unavailable listing capability is reported as a warning, while a missing/empty output fails the build result. Process output remains available through the returned process streams.

The controller accepts BrowserRuntime, VivariRuntime, or another provider implementing the exported `RuntimeLifecycleProvider` contract. It does not own or dispose the provider. Capability declarations in the project config are compared with the provider's advertised capability IDs; missing capabilities are reported in lifecycle state and are not silently granted. Lifecycle state reports `processStarted`, `serverListening`, health-check and route-check status separately. `browserLoaded`, `applicationMounted` and `consoleErrors` remain `not-run` without a browser automation adapter; the corresponding warnings are exposed instead of treating an HTTP response as proof of a rendered app.

Commands are tokenized into an executable and argument vector. Shell operators, command substitution, redirects and environment expansion are rejected by this controller; a provider may impose further command restrictions. BrowserRuntime is browser-worker execution with bounded process lifetimes and a limited Node-compatible surface; providers with native process spawning (such as a configured Vivari VM) can run broader project toolchains.

HTTP health and route checks do not prove that the application mounted in a browser or that the browser console is error-free. When those checks are requested without a browser automation adapter, lifecycle state includes explicit warnings.

## Security and execution boundary

- Configuration files are parsed as YAML or JSON data; JavaScript config files are not evaluated.
- Commands are validated strings in a plan. Resolving a plan does not execute them.
- Secret values must not be stored in the config. Use `secret://` references and obtain real values through a separately authorized secrets provider.
- Runtime capability declarations are requests/metadata, not grants. A host must compare them to its actual capabilities before execution.
- Deployment metadata does not provision or publish infrastructure by itself.


## 0.5.9 resolution behavior

framework: auto, language: auto and runtime.packageManager: auto resolve to statically detected project facts. An omitted package manager is also inferred from a supported lockfile. Inferred package.json scripts resolve to npm run <script-name> so npm interprets operators such as &&; explicit project/API commands are left unchanged. When package.json exists and no install command is configured, lifecycle.install() uses the resolved package manager's install operation.
## Vivari working directories and preview assets

Vivari starts project processes with the configured absolute workspace root as their initial working directory. An application can still change directory in an npm lifecycle script, for example `cd server && node index.ts`. Do not use `process.cwd()` as the permanent location of application assets: the build and server scripts can run with different cwd values.

Resolve paths relative to the ESM module that owns them. For example, when `server/index.ts` and `scripts/build.ts` both live one directory below the project root, each can derive its own project root:

```ts
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(MODULE_DIR, '..');
const DISTDIR = resolve(PROJECT_ROOT, 'dist');
const SRCDIR = resolve(PROJECT_ROOT, 'src');
const DATA_DIR = resolve(PROJECT_ROOT, 'data');
```

Adjust the `..` depth to match the actual module location. Derive the values independently in the build module and server module; do not copy a cwd-relative path calculated by a different process.

### Automatic startup diagnostics

When Vivari starts `npm build`, `npm dev`, `npm preview`, `npm start` or `npm test`, the SDK inspects the selected `package.json` script and emits a diagnostic containing the manifest path, declared command, initial/effective cwd and the apparent Node/TypeScript entrypoint. It also reports whether that file exists. When the selected entrypoint is JavaScript and a sibling TypeScript source counterpart exists, the SDK emits a warning and includes the alternate path. This reveals when npm is configured to execute `server/index.js` while a developer may be editing `server/index.ts`, without requiring an agent to invoke a diagnostic tool.

For straightforward interactive shell commands such as `cd server && npm start`, the effective shell cwd is included. A dynamic path or complex shell command that cannot be resolved safely is reported as unknown; the SDK does not guess or change how the command executes. Diagnostic inspection is best-effort and does not block project startup.

