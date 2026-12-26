#!/usr/bin/env python3
"""Regression test: source archives must extract directly into the project root."""
import shutil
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
            # CI may not have a local virtual environment. Create a tiny .venv
            # sentinel when absent so this test always exercises the exclusion.
            venv_dir = ROOT / '.venv'
            created_venv = not venv_dir.exists()
            probe = venv_dir / '__package_source_exclusion_probe__.txt'
            if created_venv:
                venv_dir.mkdir()
            # A legitimate source directory named `sdk` must not be mistaken
            # for a wrapper folder around the whole project.
            sdk_dir = ROOT / 'sdk'
            created_sdk = not sdk_dir.exists()
            sdk_probe = sdk_dir / '__package_source_root_probe__.txt'
            if created_sdk:
                sdk_dir.mkdir()
            try:
                probe.write_text('must not enter source archive', encoding='utf-8')
                sdk_probe.write_text('legitimate root source directory', encoding='utf-8')
                result = subprocess.run(
                    [sys.executable, 'scripts/package-source.py', '--output', str(output)],
                    cwd=ROOT, check=False, capture_output=True, text=True,
                    encoding='utf-8', errors='replace',
                )
                if result.returncode != 0:
                    self.fail(
                        'source packager failed (exit %s)\nSTDOUT:\n%s\nSTDERR:\n%s'
                        % (result.returncode, result.stdout, result.stderr)
                    )
                with ZipFile(output) as archive:
                    names = set(archive.namelist())
                    self.assertNotIn('.venv/__package_source_exclusion_probe__.txt', names)
                    self.assertFalse(any(name.lower().startswith(('.venv/', 'venv/', 'env/')) for name in names))
                    self.assertIn('package.json', names)
                    self.assertIn('package-lock.json', names)
                    self.assertIn('sdk/__package_source_root_probe__.txt', names)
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
                    self.assertFalse(any('/node_modules/' in name for name in names))
                    self.assertFalse(any(name.startswith('dist/') for name in names))
                    self.assertFalse(any(name.startswith('.vivari/') for name in names))
            finally:
                if probe.exists():
                    probe.unlink()
                if created_venv and venv_dir.exists():
                    shutil.rmtree(venv_dir)
                if sdk_probe.exists():
                    sdk_probe.unlink()
                if created_sdk and sdk_dir.exists():
                    shutil.rmtree(sdk_dir)



if __name__ == '__main__':
    unittest.main(verbosity=2)
