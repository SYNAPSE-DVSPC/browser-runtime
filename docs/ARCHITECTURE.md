# Architecture
`index.ts` (lifecycle, processes, shell, ports) → `vfs.ts`, `npm.ts`, `transform.ts` → `ExecutionEngine` (`engine.ts`, one Web Worker per process).

Lifecycle: running → completed | failed | cancelled | timeout. New engines implement `spawn(job, emit)` returning `{kill, send}`.

# Threat model
Protects against: hung or noisy programs (timeout, output and process limits).
Does **not** protect against hostile code, including installed packages: it can use the network (restricted only by the page's CSP) and the host origin's storage, forge engine messages, and the preview can script the host page. Memory and disk use are unlimited. Deploy on a dedicated origin holding no secrets or user sessions.
