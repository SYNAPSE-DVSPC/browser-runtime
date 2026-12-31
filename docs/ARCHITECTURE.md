# Architecture

Browser Runtime separates project understanding, execution planning, provider execution and evidence collection.

## Execution path

1. **Workspace discovery** — Runtime Intelligence inspects bounded manifests and source evidence without running scripts or configuration.
2. **Configuration resolution** — runtime-config.ts reads .synapse/project.yml or Browser Runtime YAML/JSON configuration as inert data. Explicit API/project values take precedence over package-script fallbacks, static detection and defaults. The result is a normalized plan with field provenance, warnings and capability requirements.
3. **Provider qualification** — BrowserRuntime, VivariRuntime or another compatible provider exposes its actual execution, filesystem and preview capabilities. Missing configured capabilities are reported; they are not silently granted.
4. **Lifecycle orchestration** — lifecycle.ts runs parsed commands through the provider, manages persistent development/production processes, waits for ports, checks HTTP health/routes and reports structured lifecycle/verification state. It does not provision cloud infrastructure.
5. **Preview and change propagation** — the HMR coordinator watches workspace mutations, classifies changes, tracks relative module dependencies and transports updates over a versioned MessagePort protocol. Linked CSS is updated in place; unsupported JS/TS updates use a full reload.
6. **Evidence** — process start, port listening, HTTP health and route checks are distinct from browser load, application mount and console checks. Browser-only checks remain not-run without a browser automation adapter.

## Main modules

- src/runtime-config.ts: inert configuration discovery, validation, precedence and normalized execution plans.
- src/lifecycle.ts: provider-backed install/build/test/start/stop/restart orchestration.
- src/hmr.ts: workspace watcher, reverse dependency graph, HMR adapter contract and MessagePort coordinator.
- src/index.ts: public exports for runtime, configuration, lifecycle and HMR APIs.
- src/engine.ts, src/vfs.ts, src/npm.ts, src/transform.ts: worker execution, virtual filesystem, constrained package installation and source transforms.
- src/vivari.ts: adapter for a host-owned VM provider.

## Threat model

The default Browser Runtime worker is not a hardened multi-tenant sandbox. Worker code retains browser-origin network capabilities; filesystem checks constrain SDK-mediated workspace access, not arbitrary hostile code. Use a separately isolated VM/container/provider with resource quotas and enforced egress policy for untrusted customer workloads. A separate preview origin reduces exposure but does not provide OS-level isolation.

See [the public security model](public/SECURITY.md) for deployment requirements and provider boundaries.
