# Upload Browser Runtime to GitHub

Canonical repository: <https://github.com/SYNAPSE-DVSPC/browser-runtime>

The repository is intended to use the existing **`main`** branch. Do not create a feature branch for the initial upload or isolate the release work on another branch.

## Empty repository created in SYNAPSE-DVSPC

Extract the release-preparation source archive into a clean folder, open a terminal in the folder containing `package.json`, and run:

```sh
git init -b main
git add .
git commit -m "Prepare Browser Runtime 0.5.6 release"
git remote add origin https://github.com/SYNAPSE-DVSPC/browser-runtime.git
git push -u origin main
```

Before pushing, confirm the GitHub repository is owned by the `SYNAPSE-DVSPC` organization and that [GC (`gc-ed-ship`)](https://github.com/gc-ed-ship) has write/admin access. Do not commit `.env` files, npm tokens, browser session state, `node_modules`, `dist`, or `.vivari`.

## If the GitHub repository is not empty

Clone the repository first, copy the prepared source into that working tree, review the diff, then commit and push directly to `main`. Do not force-push over existing repository content. Resolve any README/license conflicts deliberately before pushing.

```sh
git clone https://github.com/SYNAPSE-DVSPC/browser-runtime.git
cd browser-runtime
# Copy the prepared project files into this clone, preserving .git.
git status --short
git diff --check
git add .
git commit -m "Prepare Browser Runtime 0.5.6 release"
git push origin main
```

## After the first push

1. Confirm GitHub Actions CI runs on `main` and passes on Node 22, 24 and 26.
2. Review repository Settings: enable private vulnerability reporting, require CI checks on `main`, and disable force pushes for the protected branch.
3. Confirm the package name `browser-runtime` is available and the intended npm publisher has ownership/access.
4. Complete the full [release checklist](public/RELEASING.md) before creating `v0.5.6` or publishing to npm.
