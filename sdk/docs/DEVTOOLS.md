# Dev tools
## People
- IDE: **DevTools** in the terminal header shows preview console, errors and terminal lines.
- Remote browser: **DevTools** shows console, page errors, network and a JavaScript console.

## AI agents
`definitions` are tool schemas (name, description, input_schema); `call(name, input)` runs them.
- IDE page, `window.agent`: list_files, read_file, write_file, run, http_request, runtime_state, logs, editor_problems, python_request.
- `remoteBrowser(...).tools`: navigate, snapshot, click, fill, evaluate, screenshot, logs, dialog. Acts on the session the person sees.
- Node: `const a = await connectAgent(url, token)` (`browser-runtime/agent-client`), then `a.command('snapshot')`. Separate session.

Your own app: `agentTools(vivariRuntime, new DevLog())` and `watchPreview(log, element)`.

## Limits
Preview console needs `previewHook` in the page (Vite starters have it). No preview network capture, breakpoints or profiler. Language and Python server output is not all captured.

## Safety
Logs and page content are untrusted input to an agent (prompt injection). `evaluate` runs any code in the page, and logged URLs may contain tokens.
