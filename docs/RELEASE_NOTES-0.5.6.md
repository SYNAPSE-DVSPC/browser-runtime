# Browser Runtime 0.5.6

## IDE preview downloads

- Added the `allow-downloads` sandbox permission to the IDE's isolated preview iframe so a user-initiated download (for example, a conformance ledger JSON export) can complete.
- Kept the existing iframe sandbox controls for scripts, same-origin behavior, forms and popups; this does not turn the preview into a trusted origin or relax the separate execution boundary.

## Release metadata

- Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime
- Project lead: GC (https://github.com/gc-ed-ship)
- Repository organization: SYNAPSE-DVSPC (https://github.com/SYNAPSE-DVSPC)

This source is a pre-1.0 release candidate. This note does not claim that version 0.5.6 has been published to npm.
