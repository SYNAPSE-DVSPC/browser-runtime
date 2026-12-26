# Contributing to Browser Runtime

Browser Runtime is being developed in public. The most useful contributions are reproducible evidence, narrowly scoped adapter work, runtime compatibility research and documentation that makes boundaries clearer.

## Contribution areas

- **Framework and backend adapters:** add one adapter at a time, preserving existing implementations and declaring concrete requirements.
- **Conformance fixtures:** provide real minimal projects, nested/monorepo layouts, malformed-but-common project shapes, and meaningful interaction/API checks.
- **Runtime engines:** investigate browser/WASM compatibility, native dependency constraints, assets, licensing and resource limits.
- **Operator and agent tools:** improve shared tools without creating divergent human-only and agent-only behavior.
- **Security and documentation:** report path traversal, origin, egress, resource exhaustion, secret exposure or inaccurate capability claims with a reproducible fixture.

## Evidence standard

A framework name in a manifest is recognition, not support. A contribution should report each relevant state separately:

1. Recognized from static evidence.
2. Qualified against explicit runtime capabilities.
3. Dependencies installed.
4. Process started and health-checked.
5. Preview rendered.
6. Meaningful interactions and backend behavior verified.

Record versions, environment, fixture shape, commands, outputs, limitations and failures. Use `blocked` or `not run` where prerequisites are unavailable. Never substitute a mock response or an HTTP 200 from an unrelated process for a real capability check.

## Safety and scope

- Do not execute project configuration or lifecycle scripts during Runtime Intelligence discovery.
- Keep discovery bounded and read-only.
- Do not add dependencies without explaining why they are required.
- Preserve the existing adapter catalogue and tests; prefer surgical changes.
- Do not claim Browser Runtime is full Node.js or a hostile-code sandbox.
- Treat VM/container isolation and network egress enforcement as provider responsibilities.
- Verify third-party runtime licenses before distributing their assets.

## Local development

```sh
npm ci
npm run build
npm test
npm run test:detector
npm run test:upload
npm run test:preview-bridge
npm run test:ide-ui
npm run test:ide-api
```

For the public site and first-party playground:

```sh
npm run site
```

For the full IDE:

```sh
npm run ide
```

Vivari setup is optional and is only needed for its VM execution path. Browser tests require Python Playwright and browser binaries; Vivari tests require its setup. Report missing prerequisites honestly.

## Project direction

The product direction and current core implementation are led by [GC (`gc-ed-ship`)](https://github.com/gc-ed-ship) within [SYNAPSE-DVSPC](https://github.com/SYNAPSE-DVSPC), the organization hosting the repository. Contributor names and roles will be published only with their consent. The goal is to build a composable runtime ecosystem that understands projects, selects a suitable execution backend, gives people and agents shared tools, and publishes evidence for what works.
