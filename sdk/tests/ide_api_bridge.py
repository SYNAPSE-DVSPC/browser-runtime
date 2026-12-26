"""Static contract checks for the IDE-managed Python ASGI sidecar bridge."""
from pathlib import Path
import unittest

SOURCE = (Path(__file__).parents[1] / "ide" / "main.js").read_text(encoding="utf-8")

class IdePythonApiBridgeTests(unittest.TestCase):
    def test_backend_is_opt_in_by_project_file(self):
        self.assertIn("projectFiles.includes('backend/main.py')", SOURCE)
        self.assertIn("PythonServer.start(code", SOURCE)
        self.assertIn("backend/requirements.txt", SOURCE)

    def test_preview_messages_are_origin_and_frame_scoped(self):
        self.assertIn("event.origin !== previewOrigin", SOURCE)
        self.assertIn("event.source !== frame.contentWindow", SOURCE)
        self.assertIn("data.path.startsWith('/api/')", SOURCE)

    def test_request_size_and_methods_are_bounded(self):
        self.assertIn("data.body.length > 1024 * 1024", SOURCE)
        self.assertIn("['GET','POST','PUT','PATCH','DELETE']", SOURCE)

    def test_agent_tool_can_call_active_python_api(self):
        self.assertIn("python_api_request:", SOURCE)
        self.assertIn("apiServer.request(a.path", SOURCE)

    def test_stop_and_pagehide_dispose_sidecar(self):
        self.assertIn("apiServer?.dispose()", SOURCE)
        self.assertIn("apiController?.abort()", SOURCE)

if __name__ == "__main__":
    unittest.main(verbosity=2)
