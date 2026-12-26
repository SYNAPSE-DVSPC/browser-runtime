#!/usr/bin/env python3
"""Regression test: source archives must extract directly into the project root."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


class SourceArchiveLayoutTests(unittest.TestCase):
    def test_source_archive_has_project_files_at_root_and_excludes_generated_dirs(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / 'browser-runtime-source.zip'
            subprocess.run(
                [sys.executable, 'scripts/package-source.py', '--output', str(output)],
                cwd=ROOT, check=True, capture_output=True, text=True,
            )
            with ZipFile(output) as archive:
                names = set(archive.namelist())
                self.assertIn('package.json', names)
                self.assertIn('package-lock.json', names)
                self.assertIn('src/index.ts', names)
                self.assertIn('ide/serve.py', names)
                self.assertIn('ide/main.js', names)
                self.assertIn('playground/main.js', names)
                self.assertIn('scripts/start-all.mjs', names)
                self.assertIn('scripts/check-release.mjs', names)
                self.assertIn('CHANGELOG.md', names)
                self.assertIn('SECURITY.md', names)
                self.assertIn('CODE_OF_CONDUCT.md', names)
                self.assertIn('docs/GITHUB-SETUP.md', names)
                self.assertIn('.github/workflows/ci.yml', names)
                self.assertFalse(any(name.startswith('sdk/') for name in names))
                self.assertFalse(any('/node_modules/' in name for name in names))
                self.assertFalse(any(name.startswith('dist/') for name in names))
                self.assertFalse(any(name.startswith('.vivari/') for name in names))


if __name__ == '__main__':
    unittest.main(verbosity=2)
