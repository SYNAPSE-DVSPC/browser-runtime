# Working with the existing GitHub repository

Canonical repository: https://github.com/SYNAPSE-DVSPC/browser-runtime

The repository already exists and the active development branch is main. Normal work is performed directly on main. Do not initialize a replacement repository, create a feature branch, force-push or overwrite existing history.

## Standard workflow

1. Confirm the local checkout is the canonical repository and is on main.
2. Fetch and inspect origin/main before editing. If it has moved, reconcile the workspace first.
3. Make the smallest coherent change and add focused tests.
4. Run the relevant validation commands, then inspect git diff --check and git status.
5. Commit and push to origin main only when the expected remote head still matches the parent commit.
6. Verify the remote main SHA and the GitHub Actions checks for the pushed commit.

## Release workflow

Package version, CHANGELOG, README, public documentation, release notes and website links must agree before a release tag is created. npm publication is a separate maintainer action. The prepublishOnly script runs the mandatory release metadata, typecheck, test:release and package-verification gates; a green core test alone is not sufficient.

The current 0.5.8 source release guide is docs/public/RELEASING.md. Initial repository-upload instructions are intentionally not repeated here because this repository is already established.
