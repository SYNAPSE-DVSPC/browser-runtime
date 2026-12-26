# FastAPI sidecar in the Runtime IDE

The example IDE supports a project-local FastAPI backend without requiring a second browser-visible server. When the active project contains `backend/main.py`, the IDE starts that file using the SDK `PythonServer` (Pyodide) and serves its ASGI application by direct in-worker request dispatch. The IDE starts the sidecar before running the Vite command.

## Project layout

```text
backend/
  main.py
  requirements.txt  # optional; defaults to fastapi
src/
  api.js            # optional preview-to-IDE request client
```

`backend/requirements.txt` contains one pip/micropip requirement per line. `fastapi` is the default when the file is absent. The Python source must expose an ASGI application named `app`.

## Preview bridge

The Vite preview calls `/api/*` with the `apiRequest()` helper from `src/api.js`. Requests are posted to the IDE host, which accepts them only when both the origin is the configured Vivari preview origin and the source is the active preview iframe. Only GET, POST, PUT, PATCH and DELETE are forwarded; request bodies are capped at 1 MiB; the route must begin with `/api/`; only content-type and accept headers are passed through. The host dispatches requests using `PythonServer.request()` and sends the response back to the originating iframe.

The IDE agent exposes `python_api_request` with the same `/api/*` path restriction while the sidecar is running.

## Runtime boundaries

- This is ASGI request dispatch inside one Pyodide worker, not Uvicorn, a TCP listener or a production ASGI server.
- Requests are serialized because the interpreter runs in one worker. Streaming, WebSockets, real threads and background tasks are not supported.
- Packages are installed into the Pyodide environment at startup; network/PyPI reachability is required for packages that are not already available.
- The sidecar is disposed when the IDE Stop action stops the current run or the IDE page unloads. In-memory data is lost when it stops.
- Pyodide 314 bundles SQLite in its standard library; `sqlite3` can be imported by the application. This still provides only in-memory data unless the application explicitly implements persistence.
- This local bridge is a development feature, not an authorization mechanism. Do not expose privileged production operations through it.
