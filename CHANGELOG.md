# Changelog

Notable user-facing changes are recorded here. Detailed engineering notes live in `docs/`.

## 0.5.6 — 2026-12-26

- Enabled user-triggered downloads inside the isolated IDE preview iframe, allowing browser-based tools such as conformance report exporters to download artifacts without removing the iframe sandbox.
- Kept download permission scoped to the existing sandboxed preview; scripts, forms and popups remain separately controlled.
- Published as `@gc_synapse/browser-runtime@0.5.6`; the npm registry reports both `latest` and `beta` dist-tags at `0.5.6`.
- Known limitation: React and Vue IDE starter previews in Browser Runtime mode remain unqualified; automated Chromium starts their servers but does not render their preview frames. Svelte and Solid passed the same template run. This does not block the SDK/product beta gate and is reported separately.

## 0.5.5

- Hardened Vivari filesystem directory classification and prevented the editor from opening directories as files.
- Added an explicit `EISDIR` diagnostic and focused regression coverage.

## 0.5.4

- Corrected source archive layout and added a regression test for root-level extraction.

## 0.5.3

- Fixed first-party preview setup routing and strengthened local stack startup checks.
