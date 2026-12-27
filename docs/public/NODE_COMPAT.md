# Node.js compatibility
The default SDK execution engine is browser-only: it requires a browser `Worker` and browser APIs, and is not a Node.js process runner. Node.js 22+ is used for development tooling and the optional server-side remote-browser service. The following table describes the deliberately partial Node-compatible APIs emulated inside the browser worker.

Each worker process receives a start-time filesystem snapshot. Conflicting writes to a path changed since process startup fail with a workspace-conflict diagnostic; running processes do not see arbitrary live filesystem edits.

| API | Status |
|---|---|
| CommonJS; ESM and TypeScript (compiled) | partial |
| process | partial: argv, env, cwd, exit, exitCode, nextTick, stdout/stderr.write |
| fs | partial: existsSync, readFileSync, text/binary writeFileSync, readdirSync, mkdirSync, matching fs/promises subset |
| path | partial: join, resolve, dirname |
| http | partial: createServer with request headers/body and text responses |
| events, stream, buffer | adapter: `npm install events stream-browserify buffer util` |
| util, url, querystring, string_decoder, assert | adapter via npm package, not tested directly |
| https, net, dgram, os, child_process, worker_threads, native addons | unsupported |
| crypto | partial: randomUUID, randomBytes, createHash (SHA family, needs sha.js and buffer) |
| rm, stat, rename inside programs; streaming responses and full Node request-stream semantics | planned |
