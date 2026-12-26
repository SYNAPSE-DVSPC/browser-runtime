# Node.js compatibility
Nothing is fully supported yet. Each worker process receives a start-time filesystem snapshot. Conflicting writes to a path changed since process startup fail with a workspace-conflict diagnostic; running processes do not see arbitrary live filesystem edits.

| API | Status |
|---|---|
| CommonJS; ESM and TypeScript (compiled) | partial |
| process | partial: argv, env, cwd, exit, exitCode, nextTick, stdout/stderr.write |
| fs | partial: existsSync, readFileSync, writeFileSync (text), readdirSync, mkdirSync, matching fs/promises |
| path | partial: join, resolve |
| http | partial: createServer, text responses |
| events, stream, buffer | adapter: `npm install events stream-browserify buffer util` |
| util, url, querystring, string_decoder, assert | adapter via npm package, not tested directly |
| https, net, dgram, os, child_process, worker_threads, native addons | unsupported |
| crypto | partial: randomUUID, randomBytes, createHash (SHA family, needs sha.js and buffer) |
| rm, stat, rename inside programs; request bodies | planned |
