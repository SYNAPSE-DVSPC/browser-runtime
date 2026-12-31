# Browser Runtime 0.5.6

## IDE preview downloads

- Added the `allow-downloads` sandbox permission to the IDE's isolated preview iframe so a user-initiated download (for example, a conformance ledger JSON export) can complete.
- Kept the existing iframe sandbox controls for scripts, same-origin behavior, forms and popups; this does not turn the preview into a trusted origin or relax the separate execution boundary.

## Release metadata

- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- Project lead: GC (https://github.com/gc-ed-ship)
- Repository organization: SYNAPSE-DVSPC (https://github.com/SYNAPSE-DVSPC)

This note was written for the 0.5.6 source candidate. Version 0.5.6 was subsequently published to npm on 2026-12-26 and was later superseded by 0.5.7.
