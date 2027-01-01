# Browser Runtime 0.5.9 release notes

Version 0.5.9 focuses on process lifetime, async completion, HTTP request bodies, configuration and lifecycle startup.

## Fixes

- Stop npm command timers when child services start listening and chain that event through direct, shell-chained and nested npm scripts.
- Track Web Crypto and WebAssembly Promises until they settle.
- Preserve UTF-8 request bodies when browser chunks are concatenated without Node Buffer.
- Resolve framework, language and package-manager auto values from static detection; infer package manager from lockfiles.
- Run inferred package scripts through npm run, while preserving explicit commands.
- Infer npm install when package.json exists and no install command is configured.
- Fail promptly if a service exits during health-check verification.
- Reject Express 4/5 explicitly on WorkerJsEngine with an actionable VivariRuntime recommendation.

## Express boundary

Express 4/5 need a fuller Node and OS environment than WorkerJsEngine provides. The default engine now returns ERR_UNSUPPORTED_CAPABILITY and recommends VivariRuntime. The repository's tests/vivari.py is the real Express-on-Vivari VM/browser integration; its result must pass before making that support claim.

## Release status

The regression suite runs as part of npm test. A source push does not publish the npm package. Record unavailable browser prerequisites as blocked, not passed.
