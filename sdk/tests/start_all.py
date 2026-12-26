#!/usr/bin/env python3
"""The all-in-one launcher must reject a stale process on a configured port."""
import os
import socket
import subprocess
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


class StartAllPortTests(unittest.TestCase):
    def test_existing_listener_is_rejected_before_build_or_child_launch(self):
        busy = free_port()
        other = []
        while len(other) < 4:
            candidate = free_port()
            if candidate != busy and candidate not in other:
                other.append(candidate)

        holder = subprocess.Popen(
            ['node', '-e', f"require('http').createServer((req,res)=>res.end('old server')).listen({busy}, '127.0.0.1')"],
            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            deadline = time.time() + 4
            while time.time() < deadline:
                if holder.poll() is not None:
                    self.fail('Could not start the simulated stale listener')
                try:
                    with socket.create_connection(('127.0.0.1', busy), timeout=0.2):
                        break
                except OSError:
                    time.sleep(0.05)
            else:
                self.fail('Simulated stale listener did not open')

            env = {
                **os.environ,
                'PORT': str(busy),
                'PREVIEW_PORT': str(other[0]),
                'IDE_PORT': str(other[1]),
                'IDE_PREVIEW_PORT': str(other[2]),
                'BROWSER_PORT': str(other[3]),
            }
            result = subprocess.run(
                ['node', 'scripts/start-all.mjs'], cwd=ROOT, env=env,
                capture_output=True, text=True, timeout=8,
            )
            output = result.stdout + result.stderr
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(f'Site port {busy} is already in use', output)
            self.assertNotIn('Dependencies are not installed', output)
        finally:
            holder.terminate()
            try:
                holder.wait(timeout=2)
            except subprocess.TimeoutExpired:
                holder.kill()
                holder.wait(timeout=2)


if __name__ == '__main__':
    unittest.main(verbosity=2)
