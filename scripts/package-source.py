#!/usr/bin/env python3
"""Create a clean source ZIP with project files at the archive root."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED_DIRS = {
    '.git', '.hg', '.svn', 'node_modules', 'dist', '.vivari', '.next',
    '.venv', 'venv', 'env', '.tox', '.nox',
    '.turbo', '.cache', '__pycache__', '.pytest_cache', '.mypy_cache',
    'coverage', 'playwright-report', 'test-results',
}
EXCLUDED_FILES = {'.DS_Store', 'Thumbs.db'}
REQUIRED_ROOT_FILES = {
    'package.json', 'package-lock.json', 'README.md', 'src/index.ts',
    'ide/serve.py', 'ide/main.js', 'playground/main.js',
    'scripts/start-all.mjs', 'scripts/serve-site.py', 'scripts/check-release.mjs',
    'CHANGELOG.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', 'docs/GITHUB-SETUP.md', '.github/workflows/ci.yml',
}


def source_files(output: Path):
    for current, dirs, files in os.walk(ROOT):
        # Windows environments commonly use .venv; compare case-insensitively
        # so .VENV and Venv are excluded as well.
        dirs[:] = sorted(d for d in dirs if d.casefold() not in EXCLUDED_DIRS)
        base = Path(current)
        for filename in sorted(files):
            path = base / filename
            rel = path.relative_to(ROOT).as_posix()
            if filename in EXCLUDED_FILES or filename == '.env' or filename.startswith('.env.') or path.suffix in {'.pyc', '.pyo'}:
                continue
            if path.resolve() == output:
                continue
            yield path, rel


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, help='Destination ZIP path')
    args = parser.parse_args()
    output = Path(args.output).expanduser().resolve()
    if output.suffix.lower() != '.zip':
        parser.error('output must have a .zip extension')
    output.parent.mkdir(parents=True, exist_ok=True)

    entries = list(source_files(output))
    names = {rel for _, rel in entries}
    missing = sorted(REQUIRED_ROOT_FILES - names)
    if missing:
        raise SystemExit('Refusing to package an incomplete project; missing: ' + ', '.join(missing))

    manifest = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))
    with ZipFile(output, 'w', compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for path, rel in entries:
            archive.write(path, rel)
    with ZipFile(output) as archive:
        # Validate the project by its required root-level files, not by banning
        # a directory name such as `sdk` that may be a legitimate source folder.
        archived_names = set(archive.namelist())
        required_root = {'package.json', 'package-lock.json', 'README.md', 'src/index.ts', 'ide/serve.py'}
        missing_root = sorted(required_root - archived_names)
        if missing_root:
            raise SystemExit(
                'Archive layout validation failed; missing project-root entries: '
                + ', '.join(missing_root)
            )
    print(f"Created {output} ({len(entries)} files) for browser-runtime {manifest['version']}")


if __name__ == '__main__':
    main()
