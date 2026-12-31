# Historical execution-engine evaluation

This document records earlier exploratory evaluations. It is not the current Browser Runtime compatibility matrix and must not be used as release evidence for a later package version without rerunning the fixture against that exact version.

## almostnode 0.2.14 (MIT), December 2026

Probed in Node 22 using its main-thread createContainer(). It was not tested in a browser or sandbox mode.

- Its SHA-256 result did not match the standard digest; the source described the hash as non-cryptographic.
- Express installed and listened, but the tested request returned an internal error.
- Its ViteDevServer is a separate implementation and loaded dependencies from CDNs.
- The tested environment modified process.exit in the host script.

Decision at the time: not adopted because the observed behavior could report incorrect results as success.

## OpenContainer

The earlier probe on 2026-12-24 could not be completed because npm metadata and the repository tarball returned 404. This is a historical result, not a current availability claim.

## Vivari adapter experiment

The earlier headless Chromium spike verified selected process, npm, Express and Vite preview behavior. The initial live-update failure was later resolved in that fixture by attaching the preview and moving the project out of the root path.

Current Vivari adapter behavior and release readiness must be taken from provider documentation, adapter tests and the GitHub Actions run for the exact commit. Do not treat this historical spike as proof of the full 0.5.8 browser/Vivari matrix.
