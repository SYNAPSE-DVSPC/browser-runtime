# Runtime Intelligence

Runtime Intelligence is a read-only project discovery API for identifying project roots, languages, package managers, build tools, and framework candidates in an existing workspace.

```ts
import { detectProject } from 'browser-runtime';

const analysis = await detectProject(runtime);
for (const project of analysis.roots) {
  console.log(project.path, project.frameworks, project.packageManagers);
}
```

`runtime` must provide `listTree()` (or `list()`) and `readText()`. `BrowserRuntime` and `VivariRuntime` implement this shape. A caller can also provide a filesystem wrapper with the same methods.

## What it does

- Finds multiple project roots, including nested applications in a monorepo.
- Detects JavaScript and Python frameworks from manifest dependencies and dedicated configuration/entrypoint names.
- Recognizes npm, pnpm, Yarn, Bun, pip, uv, Poetry and Pipenv metadata.
- Detects Vite, Webpack, Rspack, Rsbuild, esbuild and Angular CLI signals.
- Recovers cautious framework candidates from malformed JSON manifests and reports the loss of confidence.
- Uses a bounded sample of likely entrypoint/source files for static import-token matching when manifests are missing or incomplete.
- Reports evidence, confidence, conflicting package-manager markers, and whether an existing IDE starter is available.

## What it deliberately does not do

Discovery never executes package scripts, shell commands, Python modules, build files, or framework configuration files. It reads selected source files only as bounded plain text to match import declarations; it does not import, parse, or evaluate those modules. It does not install packages, contact registries, rewrite manifests, or decide that an arbitrary project is runnable. `qualification: "qualified"` means the static evidence is strong enough to select a framework adapter candidate; it is **not** proof that installation, startup, rendering, SSR, WebSockets, persistence, or build will work. Every framework still needs a separate adapter and execution verification.

`integration: "existing-starter"` means the IDE already has a starter template for the detected framework. It does not mean that a dedicated production-grade adapter exists for that framework. `executionStatus` remains `"not-verified"` until a later verification stage supplies real results.

## Safety and scan limits

The scanner accepts no executable callback or configuration loader. It reads dependency manifests (`package.json`, `pyproject.toml`, requirements files, `Pipfile`, and similar metadata), plus a bounded sample of likely entrypoint/source files selected by path and extension. Source content is used only for static import-token matching and is never returned in the analysis. Framework/build configuration files and lockfiles are classified by filename; their contents are not opened. `.env` files, shell scripts, tests, generated/dependency directories and README instructions are not read. Symlink metadata is skipped when the filesystem adapter exposes it. Paths are normalized conservatively, traversal/absolute paths and generated/dependency directories are ignored, and scan count/depth/per-file/total-byte limits are enforced.

Defaults: 5,000 paths, 20 levels of path depth, 192 KiB per manifest, 48 source files, 64 KiB per source file, and 2 MiB combined manifest/source text. Tune these with `ProjectScanOptions` for trusted, known workspaces. A filesystem adapter must itself avoid following symlinks while enumerating paths; `VivariRuntime.listTree()` already rejects symlink components.

## Current detection catalogue

Frontend: React, Vue, Svelte, Solid, Preact, Lit, Angular.

Full-stack: Next.js, Nuxt, SvelteKit, Astro, React Router Framework Mode, Django.

Backend/API: Express, Fastify, Koa, Hono, NestJS, AdonisJS, Hapi, GraphQL Yoga, Apollo Server, Mercurius, Socket.IO, tRPC, Flask, FastAPI, Starlette, Litestar, Quart.

This is a static detection catalogue, not a claim that every listed framework already has a compatible runtime adapter. Runtime support should be added only after an adapter is implemented and its one-off verification passes.


Express 4/5 can be detected as a project framework, but detection does not imply WorkerJsEngine compatibility. The default engine returns ERR_UNSUPPORTED_CAPABILITY and recommends VivariRuntime for its VM-backed Node/npm environment.
