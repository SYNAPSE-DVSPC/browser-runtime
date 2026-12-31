# Initial GitHub setup (historical guide)

Canonical repository: <https://github.com/SYNAPSE-DVSPC/browser-runtime>

The repository already exists and uses the main branch. This is retained as a historical first-upload guide only. For normal development, clone the existing repository and work directly on main; do not run git init, create a feature branch or overwrite existing repository history.

## Empty repository created in SYNAPSE-DVSPC

Extract the release-preparation source archive into a clean folder, open a terminal in the folder containing `package.json`, and run:

```sh
git init -b main
git add .
git commit -m "Initialize Browser Runtime source repository"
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
git commit -m "Initialize Browser Runtime source repository"
git push origin main
```

## After the first push

1. Confirm GitHub Actions CI runs on `main` and passes on Node 22, 24 and 26.
2. Review repository Settings: enable private vulnerability reporting, require CI checks on `main`, and disable force pushes for the protected branch.
3. Confirm the existing @gc_synapse/browser-runtime npm package is owned by the intended publisher and that the authorized maintainer has publish access.
4. Complete the current release checklist and create a tag matching the exact version in package.json only after all release gates pass.
