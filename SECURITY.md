# Security Policy

Browser Runtime is pre-1.0 development infrastructure. The worker runtime, language workers and preview bridge are not a hardened multi-tenant sandbox for hostile or mutually untrusted workloads. Review [the security model](docs/public/SECURITY.md) before deployment.

## Supported versions

Security fixes are developed against the latest release on the default branch. Pre-1.0 releases may receive fixes on a best-effort basis; there is no promise of long-term support for old minor versions.

## Reporting a vulnerability

Please do not publish exploitable details in a public issue. Use GitHub's **Private vulnerability reporting** for [SYNAPSE-DVSPC/browser-runtime](https://github.com/SYNAPSE-DVSPC/browser-runtime/security/advisories/new), or contact the repository maintainers through the organization if private reporting is unavailable.

Include the affected version/commit, impact, reproduction steps, relevant configuration and a suggested mitigation where possible. Do not include real credentials, customer data or live tokens. We will acknowledge reports and coordinate a fix/disclosure timeline with the reporter.

## Scope notes

Reports involving the external VM provider, browser hosting platform, upstream frameworks or WASM engines may require coordinated disclosure with those upstream projects. A feature's presence in this SDK does not mean the SDK itself provides an OS-level isolation boundary.
