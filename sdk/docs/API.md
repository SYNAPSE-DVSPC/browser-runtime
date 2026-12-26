# SDK API (pre-1.0, may change)
`BrowserRuntime.create({ engine?, timeoutMs=10000, maxProcesses=4, maxOutputChars=1e6, env?, fetch? })`
- `rt.fs`: mkdir, writeFile, readFile, readText, readdir, stat, exists, rm, rename, snapshot, restore
- `rt.exec(cmd, args, {timeoutMs})` → process: `stdout/stderr.subscribe(fn)`, `wait()`, `kill()`
- `rt.shell(line)` → result: processId, command, exitCode, status, stdout, stderr, durationMs, errors[{code,message}]
- `rt.onPort(fn)`, `rt.waitForPort(port, ms)`, `rt.request(port, path)`, `rt.inspect()`, `rt.bootstrap(template)`, `rt.exec("node", ["--watch", file])`
- `rt.save(name)`, `rt.load(name)` (IndexedDB), `rt.dispose()`

`VivariRuntime(vm, cwd)` (use a folder such as `/app`, call `attachPreview(iframe)` for live update, and boot Vivari with `previewOrigin` to isolate previews) shares `exec`, `onPort`, `waitForPort`, `request`, `inspect`, `dispose` (the `DevRuntime` interface) and adds `writeFile`, `readText`, `url(port, path)`.

Inside programs, `require('bundler').bundle(entry)` returns one browser script (static `require` calls only; no CSS or assets).
