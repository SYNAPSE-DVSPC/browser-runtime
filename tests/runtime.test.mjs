import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker, MessageChannel } from 'node:worker_threads';
import { Script } from 'node:vm';
import { createServer } from 'node:http';
import { BrowserRuntime, WorkerJsEngine, VirtualFS, satisfies, toolset, DevLog, VivariRuntime, agentTools, previewDiagnosticsScript } from '../dist/index.js';
import { startBrowserServer } from '../server/browser-server.mjs';

const factory = main => {
  const channel = new MessageChannel();
  const w = new Worker(`const {parentPort:p}=require('node:worker_threads');globalThis.postMessage=m=>p.postMessage(m);p.once('message',m=>{const port=m.port;(${main})({post:m=>port.postMessage(m),on:f=>port.on('message',f)})})`, { eval: true });
  w.postMessage({ port: channel.port2 }, [channel.port2]);
  return {
    post: m => channel.port1.postMessage(m),
    onMessage: f => channel.port1.on('message', f),
    onError: f => w.on('error', e => f(e.stack)),
    terminate: () => { channel.port1.close(); void w.terminate(); },
  };
};
const make = () => BrowserRuntime.create({ engine: new WorkerJsEngine(factory), timeoutMs: 2000 });
const run = async code => { const r = await make(); r.fs.writeFile('/workspace/a.js', code); return [await r.exec('node', ['a.js']).wait(), r]; };

test('modules, fs write-back, stdout', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/m.js', 'module.exports = n => n * 2');
  r.fs.writeFile('/workspace/a.js', "const fs=require('fs'); fs.writeFileSync('out.txt', String(require('./m')(21))); console.log('ok')");
  const res = await r.exec('node', ['a.js']).wait();
  assert.equal(res.stdout, 'ok\n'); assert.equal(res.exitCode, 0); assert.equal(r.fs.readText('/workspace/out.txt'), '42');
});
test('errors, exit codes, unsupported modules', async () => {
  assert.equal((await run('throw new Error("boom")'))[0].status, 'failed');
  assert.equal((await run('process.exit(3)'))[0].exitCode, 3);
  assert.match((await run('require("express")'))[0].stderr, /unsupported-capability/);
});
test('async completion and rejection', async () => {
  assert.equal((await run('setTimeout(()=>console.log("later"),30)'))[0].stdout, 'later\n');
  assert.equal((await run('(async()=>{throw new Error("x")})()'))[0].exitCode, 1);
});
test('infinite loop is killed; dispose cancels', async () => {
  assert.equal((await run('for(;;){}'))[0].status, 'timeout');
  const r = await make(); r.fs.writeFile('/workspace/a.js', 'setInterval(()=>{},5)');
  const p = r.exec('node', ['a.js']); await r.dispose();
  assert.equal((await p.wait()).status, 'cancelled');
});
test('BrowserRuntime.writeFile creates nested workspace directories', async () => {
  const r = await make();
  await r.writeFile('src/components/App.jsx', 'export default 1');
  assert.equal(r.fs.readText('/workspace/src/components/App.jsx'), 'export default 1');
  await r.dispose();
});
test('workspace tree create and delete operations preserve protected runtime data', async () => {
  const r = await make();
  await r.createDirectory('src/components');
  await r.writeFile('src/components/Card.jsx', 'export default 1');
  assert.deepEqual(r.listTree(), { files: ['src/components/Card.jsx'], directories: ['src', 'src/components'] });
  r.deleteFile('src/components/Card.jsx');
  assert.deepEqual(r.list(), []);
  r.fs.mkdir('/workspace/src/node_modules/react', { recursive: true });
  r.fs.writeFile('/workspace/src/node_modules/react/index.js', 'protected');
  assert.throws(() => r.deleteDirectory('src'), /protected data/);
  assert.throws(() => r.deleteFile('src'), /not a file/);
  assert.throws(() => r.deleteDirectory('.'), /workspace root/);
  assert.throws(() => r.deleteFile('src/node_modules/react/index.js'), /protected workspace path/);
  assert.throws(() => r.createDirectory('.git/objects'), /protected workspace path/);
  assert.equal(r.fs.readText('/workspace/src/node_modules/react/index.js'), 'protected');
  await r.dispose();
});

test('shell and filesystem', async () => {
  const r = await make();
  const res = await r.shell('mkdir -p d/e && cd d && echo "a && b" > e/f && mv e g && cat g/f');
  assert.equal(res.stdout, 'a && b\n');
  const snap = r.fs.snapshot(); await r.shell('rm -r g'); r.fs.restore(snap);
  assert.ok(r.fs.exists('/workspace/d/g/f'));
  assert.equal((await r.shell('vite')).exitCode, 127);
  assert.equal((await r.shell('ls | cat')).status, 'failed');
});
test('semver ranges', () => {
  for (const [v, r] of [['1.4.0', '^1.2.3'], ['0.2.5', '~0.2.1'], ['2.0.0', '>= 1 <3'], ['1.9.9', '1.x']]) assert.ok(satisfies(v, r), r);
  for (const [v, r] of [['2.0.0', '^1.2.3'], ['0.3.0', '^0.2.0'], ['1.0.0', '>1']]) assert.ok(!satisfies(v, r), r);
});
test('npm install timeout is independent of the JavaScript runtime timeout', async () => {
  const r = await BrowserRuntime.create({
    engine: new WorkerJsEngine(factory),
    timeoutMs: 2000,
    fetch: async () => {
      await new Promise(resolve => setTimeout(resolve, 2100));
      throw new Error('intentional registry fixture failure');
    },
  });
  const result = await r.exec('npm', ['install', 'fixture-package']).wait();
  assert.equal(result.status, 'failed');
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /intentional registry fixture failure/);
  await r.dispose();
});

test('pending fetch and response-body reads keep the worker process alive', async () => {
  const server = createServer((_request, response) => setTimeout(() => response.end('delayed fetch result'), 500));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const r = await make();
  try {
    const code = "(async () => { const response = await fetch('http://127.0.0.1:" + address.port + "/slow'); console.log(await response.text()); })()";
    r.fs.writeFile('/workspace/fetch.js', code);
    const result = await r.exec('node', ['fetch.js'], { timeoutMs: 1800 }).wait();
    assert.equal(result.status, 'completed', result.stderr);
    assert.equal(result.stdout, 'delayed fetch result\n');
  } finally {
    await r.dispose();
    await new Promise(resolve => server.close(resolve));
  }
});


test('streamed fetch bodies keep worker execution alive through stream closure', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    response.flushHeaders();
    setTimeout(() => { response.write('stream '); setTimeout(() => response.end('complete'), 250); }, 250);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const r = await make();
  try {
    const code = "(async () => { const response = await fetch('http://127.0.0.1:" + address.port + "/stream'); const reader = response.body.getReader(); let body = ''; for (;;) { const part = await reader.read(); if (part.done) break; body += new TextDecoder().decode(part.value); } console.log(body); })()";
    r.fs.writeFile('/workspace/stream.js', code);
    const result = await r.exec('node', ['stream.js'], { timeoutMs: 1800 }).wait();
    assert.equal(result.status, 'completed', result.stderr);
    assert.equal(result.stdout, 'stream complete\n');
  } finally {
    await r.dispose();
    await new Promise(resolve => server.close(resolve));
  }
});

test('worker filesystem preserves binary writes and Node path join/dirname behavior', async () => {
  const r = await make();
  try {
    r.fs.writeFile('/workspace/fs-paths.js', "const fs = require('fs'); const path = require('path'); fs.mkdirSync('assets', { recursive: true }); fs.writeFileSync('assets/logo.bin', new Uint8Array([0, 137, 80, 78, 71, 255])); console.log(path.join('..', 'x')); console.log(path.dirname('/workspace/src/index.js'));");
    const result = await r.exec('node', ['fs-paths.js']).wait();
    assert.equal(result.status, 'completed', result.stderr);
    assert.equal(result.stdout, '../x\n/workspace/src\n');
    assert.deepEqual([...r.fs.readFile('/workspace/assets/logo.bin')], [0, 137, 80, 78, 71, 255]);
  } finally { await r.dispose(); }
});

test('HTTP preview request forwards method, headers and request body', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/http.js', "require('http').createServer((req, res) => { const chunks = []; req.on('data', chunk => chunks.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk))); req.on('end', () => { res.writeHead(200, { 'x-user': req.headers['x-user'] || '' }); res.end(req.method + ' ' + req.url + ' ' + req.headers['content-type'] + ' ' + chunks.join('')); }); }).listen(3405)");
  const process = r.exec('node', ['http.js']);
  try {
    await r.waitForPort(3405);
    const response = await r.request(3405, '/submit?ok=1', { method: 'POST', headers: { 'X-User': 'ada', 'Content-Type': 'text/plain' }, body: 'hello' });
    assert.equal(response.body, 'POST /submit?ok=1 text/plain hello');
    assert.equal(response.headers['x-user'], 'ada');
  } finally {
    process.kill();
    await process.wait();
    await r.dispose();
  }
});

test('runtime lockfile rejects registry-origin and package-path spoofing', async () => {
  const registryTarball = 'https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz';
  const invalidTarballs = [
    'https://registry.npmjs.org.evil.example/left-pad/-/left-pad-1.3.0.tgz',
    'https://registry.npmjs.org/other-package/-/other-package-1.3.0.tgz',
  ];
  for (const invalidTarball of invalidTarballs) {
    const urls = [];
    const r = await BrowserRuntime.create({
      engine: new WorkerJsEngine(factory),
      fetch: async url => {
        urls.push(String(url));
        if (String(url) === 'https://registry.npmjs.org/left-pad') {
          return new Response(JSON.stringify({
            'dist-tags': { latest: '1.3.0' },
            versions: { '1.3.0': { dist: { tarball: registryTarball, integrity: 'sha512-YQ==' }, dependencies: {} } },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('stop after URL validation', { status: 503 });
      },
    });
    r.fs.writeFile('/workspace/package.json', JSON.stringify({ dependencies: { 'left-pad': '1.3.0' } }));
    r.fs.writeFile('/workspace/runtime-lock.json', JSON.stringify({
      '/workspace/node_modules/left-pad': {
        version: '1.3.0',
        dist: { tarball: invalidTarball, integrity: 'sha512-YQ==' },
        dependencies: {},
      },
    }));
    try {
      const result = await r.exec('npm', ['install']).wait();
      assert.equal(result.status, 'failed');
      assert.deepEqual(urls, ['https://registry.npmjs.org/left-pad', registryTarball]);
      assert.equal(urls.includes(invalidTarball), false);
    } finally { await r.dispose(); }
  }
});

test('real npm install, npm start, server request', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/package.json', '{"scripts":{"start":"node s.js"}}');
  assert.equal((await r.exec('npm', ['install', 'ms']).wait()).exitCode, 0);
  r.fs.writeFile('/workspace/s.js', "const ms=require('ms');require('http').createServer((q,s)=>s.end(q.url+' '+ms('1s'))).listen(3000)");
  const port = new Promise(ok => r.onPort(ok)), p = r.exec('npm', ['start']);
  assert.equal(await port, 3000);
  assert.equal((await r.request(3000, '/x')).body, '/x 1000');
  p.kill(); assert.equal((await p.wait()).status, 'cancelled');
});
test('TypeScript object literals retain boolean property values during transpilation', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/meta.ts', 'const route: { meta: { public: boolean; requiresAuth: boolean } } = { meta: { public: true, requiresAuth: false } }; console.log(route.meta.public, route.meta.requiresAuth);');
  const result = await r.exec('node', ['meta.ts']).wait();
  assert.equal(result.status, 'completed', result.stderr);
  assert.equal(result.stdout, 'true false\n');
  await r.dispose();
});

test('TypeScript, ES modules and compile errors', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/m.ts', 'export const d = (n: number): number => n * 2');
  r.fs.writeFile('/workspace/a.ts', "import { d } from './m.js'; console.log(d(21))");
  assert.equal((await r.exec('node', ['a.ts']).wait()).stdout, '42\n');
  r.fs.writeFile('/workspace/bad.ts', 'const =');
  assert.match((await r.exec('node', ['bad.ts']).wait()).stderr, /SyntaxError.*bad\.ts/s);
});
test('bundler output runs on its own', async () => {
  const [res] = await run("require('fs').writeFileSync('m.js','module.exports=7'); require('fs').writeFileSync('e.js','globalThis.got=require(\"./m\")'); console.log(require('bundler').bundle('./e.js'))");
  new Function(res.stdout)();
  assert.equal(globalThis.got, 7);
});
test('vue server rendering', async () => {
  const r = await make();
  assert.equal((await r.exec('npm', ['install', 'vue']).wait()).exitCode, 0);
  r.fs.writeFile('/workspace/v.js', "const {createSSRApp,h}=require('vue');require('vue/server-renderer').renderToString(createSSRApp({render:()=>h('p','vue ok')})).then(console.log)");
  const res = await r.exec('node', ['v.js'], { timeoutMs: 20000 }).wait();
  assert.equal(res.stdout, '<p>vue ok</p>\n', res.stderr);
});
test('node adapters and lockfile', async () => {
  const urls = [];
  const r = await BrowserRuntime.create({ engine: new WorkerJsEngine(factory), fetch: (u, o) => (urls.push(String(u)), fetch(u, o)) });
  assert.equal((await r.exec('npm', ['install', 'events', 'stream-browserify', 'buffer', 'util']).wait()).exitCode, 0);
  r.fs.writeFile('/workspace/e.js', "const E=require('node:events');const {PassThrough}=require('stream');const e=new E();e.on('x',v=>{const s=new PassThrough();s.on('data',d=>console.log(String(d)));s.end(v)});e.emit('x','hi')");
  const res = await r.exec('node', ['e.js']).wait();
  assert.equal(res.stdout, 'hi\n', res.stderr);
  urls.length = 0;
  assert.equal((await r.exec('npm', ['install']).wait()).exitCode, 0);
  assert.ok(urls.length && urls.every(u => u.endsWith('.tgz')), 'lockfile skips metadata requests');
});
test('templates, watch reload, inspect', async () => {
  const r = await make();
  try {
    for (const name of ['vanilla', 'typescript']) {
      r.bootstrap(name);
      const p = r.exec('npm', ['start']);
      try {
        await r.waitForPort(3000, 10_000);
        assert.equal((await r.request(3000)).body, name + ' ok');
        assert.ok(r.inspect().ports.includes(3000));

        const entry = name === 'vanilla' ? 'server.js' : 'server.ts';
        const again = new Promise((resolve, reject) => {
          let off = () => {};
          const timer = setTimeout(() => {
            off();
            reject(new Error(`${name} watch reload did not re-register port 3000 within 10 seconds`));
          }, 10_000);
          off = r.onPort(port => {
            if (port !== 3000) return;
            clearTimeout(timer);
            off();
            resolve(port);
          });
        });
        r.fs.writeFile(`/workspace/${entry}`, r.fs.readText(`/workspace/${entry}`).replace('ok', 'v2'));
        await again;
        assert.equal((await r.request(3000)).body, `${name} v2`);
      } finally {
        p.kill();
        await p.wait();
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  } finally {
    await r.dispose();
  }
});
import { createHash } from 'node:crypto';
test('real hashes and directory fs', async () => {
  assert.match((await run("require('crypto').createHash('sha256')"))[0].stderr, /unsupported-capability/);
  const r = await make();
  assert.equal((await r.exec('npm', ['install', 'sha.js', 'buffer']).wait()).exitCode, 0);
  r.fs.writeFile('/workspace/h.js', "const fs=require('fs');fs.mkdirSync('o/p',{recursive:true});fs.promises.writeFile('o/p/h',require('crypto').createHash('sha256').update('a').digest('hex')).then(()=>console.log(fs.readdirSync('o/p').join()))");
  const res = await r.exec('node', ['h.js'], { timeoutMs: 8000 }).wait();
  assert.equal(res.stdout, 'h\n', res.stderr);
  assert.equal(r.fs.readText('/workspace/o/p/h'), createHash('sha256').update('a').digest('hex'));
});


test('VirtualFS restore is atomic and validates paths, parents and limits', () => {
  const fs = new VirtualFS({ maxFiles: 2, maxFileBytes: 8, maxWorkspaceBytes: 12 });
  fs.mkdir('/workspace'); fs.writeFile('/workspace/a', 'one');
  const before = fs.readText('/workspace/a');
  assert.throws(() => fs.restore([['/', { kind: 'dir', data: new Uint8Array(), mtime: 1 }], ['/escape/file', { kind: 'file', data: new Uint8Array([1]), mtime: 1 }]]), /missing parent/);
  assert.equal(fs.readText('/workspace/a'), before, 'failed restore does not mutate the live filesystem');
  assert.throws(() => fs.restore([['/', { kind: 'dir', data: new Uint8Array(), mtime: 1 }], ['/../escape', { kind: 'file', data: new Uint8Array(), mtime: 1 }]]), /invalid snapshot path/);
  assert.throws(() => fs.writeFile('/workspace/large', '123456789'), /EFBIG/);
  fs.writeFile('/workspace/b', 'two');
  assert.throws(() => fs.writeFile('/workspace/c', 'x'), /ENOSPC/);
});

test('VirtualFS rename policy and watcher failures are deterministic', () => {
  const fs = new VirtualFS(); fs.mkdir('/workspace'); fs.mkdir('/workspace/a'); fs.writeFile('/workspace/a/file', 'x');
  fs.watch(() => { throw new Error('watcher failure'); });
  assert.doesNotThrow(() => fs.writeFile('/workspace/a/file', 'y'));
  fs.rename('/workspace/a', '/workspace/b');
  assert.equal(fs.readText('/workspace/b/file'), 'y');
  fs.writeFile('/workspace/c', 'c');
  assert.throws(() => fs.rename('/workspace/c', '/workspace/b/file'), /EEXIST/);
  assert.throws(() => fs.rename('/workspace/b', '/workspace/b/child'), /EINVAL/);
});

test('closing an HTTP server rejects outstanding requests before process exit', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/server.js', `const s=require('http').createServer(()=>{}).listen(3404); setTimeout(()=>s.close(),30); setTimeout(()=>{},200)`);
  const server = r.exec('node', ['server.js']); await r.waitForPort(3404);
  const pending = r.request(3404, '/', 'GET', 60_000);
  await assert.rejects(pending, /server on port 3404 closed before responding/);
  assert.equal(server.status, 'running');
  server.kill(); await r.dispose();
});

test('request timeout rejects only the request and does not kill the server', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/server.js', `require('http').createServer((q,s)=>{if(q.url==='/slow')setTimeout(()=>s.end('late'),80);else s.end('ok')}).listen(3401)`);
  const server = r.exec('node', ['server.js']); await r.waitForPort(3401);
  await assert.rejects(r.request(3401, '/slow', 'GET', 5), /request timed out/);
  assert.equal(server.status, 'running');
  assert.equal((await r.request(3401, '/fast')).body, 'ok');
  server.kill(); assert.equal((await server.wait()).status, 'cancelled');
  await r.dispose();
});

test('duplicate port registration fails without removing the existing server', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/first.js', "require('http').createServer((q,s)=>s.end('first')).listen(3402)");
  r.fs.writeFile('/workspace/second.js', "require('http').createServer((q,s)=>s.end('second')).listen(3402)");
  const first = r.exec('node', ['first.js']); await r.waitForPort(3402);
  const second = r.exec('node', ['second.js']);
  assert.equal((await second.wait()).status, 'failed');
  assert.equal((await r.request(3402)).body, 'first');
  first.kill(); await r.dispose();
});

test('runtime disposal rejects outstanding requests and is idempotent', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/server.js', "require('http').createServer(()=>{}).listen(3403)");
  const server = r.exec('node', ['server.js']); await r.waitForPort(3403);
  const pending = r.request(3403, '/', 'GET', 60_000);
  await r.dispose();
  await assert.rejects(pending, /server process|runtime disposed/);
  await r.dispose();
  assert.throws(() => r.exec('node', ['server.js']), /runtime disposed/);
});


test('waitForPort validates port arguments and rejects immediately when runtime is disposed', async () => {
  const r = await make();
  assert.throws(() => r.waitForPort(0), /port must be an integer/);
  assert.throws(() => r.waitForPort(65536), /port must be an integer/);
  const waiting = r.waitForPort(39999, 60_000);
  await r.dispose();
  await assert.rejects(waiting, /runtime disposed/);
});

test('LanguageRuntime rejects inherited object keys as language names', async () => {
  const { LanguageRuntime } = await import('../dist/index.js');
  assert.throws(() => new LanguageRuntime('toString'), /unsupported-capability/);
  assert.throws(() => new LanguageRuntime('constructor'), /unsupported-capability/);
});

test('agent tool dispatcher validates types and rejects unknown optional-property spellings', async () => {
  const tools = toolset({ lookup: ['lookup path', { 'path?': 'string' }, a => a.path ?? 'empty'] });
  assert.equal(await tools.call('lookup', {}), 'empty');
  assert.equal(await tools.call('lookup', { path: '/workspace/a' }), '/workspace/a');
  await assert.rejects(tools.call('lookup', { path: 42 }), /path must be string/);
  await assert.rejects(tools.call('lookup', { 'path?': 'bad' }), /unexpected input property/);
  await assert.rejects(tools.call('unknown', {}), /unknown tool/);
});

test('agent tools read multiple files and perform bounded literal replacements', async () => {
  const files = new Map([
    ['src/a.js', 'const label = "old";\nconst other = "old";'],
    ['src/b.js', 'export const value = 42;'],
  ]);
  let workspaceChanges = 0;
  const runtime = {
    onWorkspaceChange: () => { workspaceChanges++; },
    list: () => [...files.keys()],
    readText: path => {
      if (!files.has(path)) throw new Error('ENOENT');
      return files.get(path);
    },
    writeFile: (path, content) => files.set(path, typeof content === 'string' ? content : new TextDecoder().decode(content)),
    exec: () => ({ wait: async () => ({ status: 'completed', exitCode: 0 }) }),
    request: async () => ({ status: 200 }),
    inspect: () => ({ ports: [], processes: [] }),
  };
  const tools = agentTools(runtime, new DevLog());
  const read = await tools.call('read_files', { paths: ['src/a.js', 'src/b.js'] });
  assert.equal(read.files.length, 2);
  assert.match(read.files[0].content, /const label/);
  const replaced = await tools.call('replace_in_file', { path: 'src/a.js', search: 'old', replace: 'new', max_replacements: 1 });
  assert.deepEqual(replaced, { path: 'src/a.js', replacements: 1, changed: true });
  assert.equal(files.get('src/a.js'), 'const label = "new";\nconst other = "old";');
  assert.equal(workspaceChanges, 1);
  await tools.call('write_file', { path: 'src/b.js', content: 'export const value = 7;' });
  assert.equal(workspaceChanges, 2, 'shared registry notifies the active operator UI after mutations');
  const unchanged = await tools.call('replace_in_file', { path: 'src/a.js', search: 'missing', replace: 'x' });
  assert.equal(unchanged.changed, false);
  await assert.rejects(tools.call('read_files', { paths: [] }), /1–20 workspace-relative paths/);
  await assert.rejects(tools.call('replace_in_file', { path: 'src/a.js', search: '', replace: 'x' }), /search must be non-empty/);
  await assert.rejects(tools.call('replace_in_file', { path: 'src/a.js', search: 'old', replace: 'x', extra: true }), /unexpected input property/);
});

test('agent upload_files accepts text and binary files with a structured schema', async () => {
  const written = new Map(), directories = new Set(), deletedDirectories = [];
  const runtime = {
    list: () => [...written.keys()], readText: path => written.get(path), writeFile: (path, data) => written.set(path, data), deleteFile: path => { written.delete(path); }, deleteDirectory: (path, recursive = true) => { deletedDirectories.push([path, recursive]); for (const key of [...written.keys()]) if (key === path || key.startsWith(path + '/')) written.delete(key); directories.delete(path); }, createDirectory: path => directories.add(path),
    exec: () => ({ wait: async () => ({ exitCode: 0 }) }), request: async () => ({}), inspect: () => ({}),
  };
  const tools = agentTools(runtime, new DevLog());
  const definition = tools.definitions.find(item => item.name === 'upload_files');
  assert.equal(definition.input_schema.properties.files.type, 'array');
  assert.equal(definition.input_schema.properties.files.items.type, 'object');
  const png = Uint8Array.from([0, 1, 2, 255]);
  const encoded = btoa(String.fromCharCode(...png));
  const result = await tools.call('upload_files', { files: [
    { path: 'src/App.jsx', content: 'export default function App() {}' },
    { path: 'public/icon.png', contentBase64: encoded },
  ] });
  assert.equal(result.filesWritten, 2);
  assert.equal(new TextDecoder().decode(written.get('src/App.jsx')), 'export default function App() {}');
  assert.deepEqual([...written.get('public/icon.png')], [...png]);
  assert.ok(tools.definitions.some(item => item.name === 'delete_file'));
  assert.ok(tools.definitions.some(item => item.name === 'delete_directory'));
  assert.ok(tools.definitions.some(item => item.name === 'create_directory'));
  await tools.call('delete_file', { path: 'public/icon.png' });
  assert.equal(written.has('public/icon.png'), false);
  await tools.call('create_directory', { path: 'src/empty' });
  await tools.call('delete_directory', { path: 'src/empty', recursive: false });
  assert.deepEqual(deletedDirectories.at(-1), ['src/empty', false]);
  written.set('old/obsolete.txt', 'obsolete');
  const replaced = await tools.call('upload_files', { mode: 'replace', files: [{ path: 'src/New.jsx', content: 'new' }] });
  assert.equal(replaced.removedFiles, 2);
  assert.equal(written.has('old/obsolete.txt'), false);
  assert.equal(new TextDecoder().decode(written.get('src/New.jsx')), 'new');
  await assert.rejects(tools.call('upload_files', { files: [{ path: 'x', content: 'a', extra: true }] }), /files must be files/);
  await assert.rejects(tools.call('upload_files', { files: [{ path: 'x', content: 'a', contentBase64: 'YQ==' }] }), /files must be files/);
});

test('Vivari filesystem adapter rejects paths outside the configured project root', async () => {
  const written = [];
  const vm = {
    fs: {
      mkdir: async p => written.push(['mkdir', p]),
      writeFile: async (p, d) => written.push(['write', p, d]),
      readFile: async p => p,
      readdir: async () => [],
      rm: async (path, options) => written.push(['rm', path, options]),
    },
    spawn: async () => { throw new Error('not used'); },
    on: () => () => {},
    previewUrl: () => '',
    attachPreview: () => () => {},
    teardown: () => {},
  };
  const runtime = new VivariRuntime(vm, '/apps/demo');
  await assert.rejects(runtime.writeFile('../secrets.txt', 'x'), /path escapes project root/);
  await assert.rejects(runtime.readText('/etc/passwd'), /path escapes project root/);
  await runtime.writeFile('src/main.ts', 'first version');
  await runtime.writeFile('src/main.ts', 'updated version');
  await assert.rejects(runtime.writeFile('node_modules/react/index.js', 'x'), { code: 'EPERM' });
  await assert.rejects(runtime.readText('.git/config'), { code: 'EPERM' });
  await assert.rejects(runtime.createDirectory('.vivari/cache'), { code: 'EPERM' });
  assert.ok(written.some(x => x[0] === 'mkdir' && x[1] === '/apps/demo/src'));
  assert.equal(written.filter(x => x[0] === 'write' && x[1] === '/apps/demo/src/main.ts').length, 2, 'writing an existing workspace path replaces its contents');
  assert.ok(written.some(x => x[0] === 'write' && x[1] === '/apps/demo/src/main.ts'));
  await runtime.deleteFile('src/main.ts');
  await runtime.deleteDirectory('src/generated');
  await runtime.createDirectory('src/components');
  assert.ok(written.some(x => x[0] === 'rm' && x[1] === '/apps/demo/src/main.ts' && x[2].recursive === false));
  assert.ok(written.some(x => x[0] === 'rm' && x[1] === '/apps/demo/src/generated' && x[2].recursive === true));
  await assert.rejects(runtime.deleteDirectory('.'), /cannot delete the project root/);
  const symlinkVm = { ...vm, fs: { ...vm.fs, readdir: async path => path === '/' ? [{ name: 'apps', isDirectory: () => true, isSymbolicLink: () => false }] : path === '/apps' ? [{ name: 'demo', isDirectory: () => true, isSymbolicLink: () => false }] : path === '/apps/demo' ? [{ name: 'link', isDirectory: false, isSymbolicLink: () => true }] : [] } };
  const symlinkRuntime = new VivariRuntime(symlinkVm, '/apps/demo');
  await assert.rejects(symlinkRuntime.writeFile('link/secret.txt', 'x'), /symbolic links are not allowed/);
  await symlinkRuntime.dispose();
  const protectedVm = { ...vm, fs: { ...vm.fs, readdir: async path => path === '/apps/demo/protected' ? [{ name: 'node_modules', isDirectory: () => true, isSymbolicLink: () => false }] : [] } };
  const protectedRuntime = new VivariRuntime(protectedVm, '/apps/demo');
  await assert.rejects(protectedRuntime.deleteDirectory('protected'), { code: 'EPERM' });
  await protectedRuntime.dispose();
  const waiting = runtime.waitForPort(45556, 60_000);
  await runtime.dispose();
  await assert.rejects(waiting, /runtime disposed/);
});


test('Vivari workspace listing uses stat to keep directories out of the file list', async () => {
  const dirs = new Set(['/apps', '/apps/demo', '/apps/demo/src', '/apps/demo/src/frameworks', '/apps/demo/src/frameworks/lit']);
  const files = new Set(['/apps/demo/src/frameworks/lit/mount.js']);
  const entries = {
    '/apps': [{ name: 'demo', isDirectory: () => false, isSymbolicLink: () => false }],
    '/apps/demo': [{ name: 'src', isDirectory: () => false, isSymbolicLink: () => false }],
    '/apps/demo/src': [{ name: 'frameworks', isDirectory: () => false, isSymbolicLink: () => false }],
    '/apps/demo/src/frameworks': [{ name: 'lit', isDirectory: () => false, isSymbolicLink: () => false }],
    '/apps/demo/src/frameworks/lit': [{ name: 'mount.js', isDirectory: () => false, isSymbolicLink: () => false }],
    '/apps/demo/src/frameworks/lit/mount.js': [],
  };
  const readCalls = [];
  const vm = {
    fs: {
      mkdir: async () => {},
      readdir: async path => entries[path] || [],
      stat: async path => ({
        isDirectory: () => dirs.has(path),
        isFile: () => files.has(path),
      }),
      readFile: async path => { readCalls.push(path); return `contents:${path}`; },
      writeFile: async () => {},
      rm: async () => {},
    },
    spawn: async () => { throw new Error('not used'); },
    on: () => () => {}, previewUrl: () => '', attachPreview: () => () => {}, teardown: () => {},
  };
  const runtime = new VivariRuntime(vm, '/apps/demo');
  assert.deepEqual(await runtime.list(), ['src/frameworks/lit/mount.js']);
  assert.deepEqual(await runtime.listTree(), {
    files: ['src/frameworks/lit/mount.js'],
    directories: ['src', 'src/frameworks', 'src/frameworks/lit'],
  });
  await assert.rejects(runtime.readText('src/frameworks/lit'), { code: 'EISDIR' });
  assert.deepEqual(readCalls, []);
  assert.equal(await runtime.readText('src/frameworks/lit/mount.js'), 'contents:/apps/demo/src/frameworks/lit/mount.js');
  assert.deepEqual(readCalls, ['/apps/demo/src/frameworks/lit/mount.js']);
  await runtime.dispose();
});

test('Vivari package manager preparation is deduplicated and cancellable', async () => {
  let spawned = 0;
  const vm = {
    fs: { mkdir: async () => {}, readdir: async () => [] },
    spawn: async (command, args) => {
      spawned++;
      assert.equal(command, 'npm'); assert.deepEqual(args, ['--version']);
      let finish;
      const exit = new Promise(resolve => { finish = resolve; });
      const output = new ReadableStream({ start(controller) { setTimeout(() => { controller.enqueue('10.9.2\n'); controller.close(); finish(0); }, 10); } });
      return { output, input: new WritableStream({ write() {} }), exit, kill() { finish(1); }, resize() {} };
    },
    on: () => () => {}, previewUrl: () => '', attachPreview: () => () => {}, teardown() {},
  };
  const runtime = new VivariRuntime(vm, '/apps/test');
  const versions = await Promise.all([runtime.preparePackageManager(), runtime.preparePackageManager()]);
  assert.deepEqual(versions, ['10.9.2', '10.9.2']);
  assert.equal(spawned, 1);
  assert.equal(await runtime.preparePackageManager(), '10.9.2');
  assert.equal(spawned, 1);
  await runtime.dispose();
});

test('Vivari package manager preparation can be aborted', async () => {
  let finish, killed = false;
  const vm = {
    fs: { mkdir: async () => {}, readdir: async () => [] },
    spawn: async () => {
      const exit = new Promise(resolve => { finish = resolve; });
      return { output: new ReadableStream({ start() {} }), input: new WritableStream({ write() {} }), exit,
        kill() { killed = true; finish(1); }, resize() {} };
    },
    on: () => () => {}, previewUrl: () => '', attachPreview: () => () => {}, teardown() {},
  };
  const runtime = new VivariRuntime(vm, '/apps/test');
  const controller = new AbortController();
  const preparing = runtime.preparePackageManager(30_000, controller.signal);
  await new Promise(resolve => setTimeout(resolve, 10));
  controller.abort();
  await assert.rejects(preparing, { name: 'AbortError' });
  assert.equal(killed, true);
  await runtime.dispose();
});

test('DevLog isolates failing subscribers and honors a zero result limit', () => {
  const log = new DevLog();
  log.subscribe(() => { throw new Error('subscriber failure'); });
  assert.doesNotThrow(() => log.add('test', 'log', 'still recorded'));
  assert.equal(log.query()[0].text, 'still recorded');
  assert.deepEqual(log.query({ limit: 0 }), []);
});

test('DevLog sequences entries, exposes cursor gaps and counts bounded-buffer eviction', () => {
  const log = new DevLog({ maxEntries: 2 });
  const first = log.add('preview', 'info', 'connected');
  const second = log.add('preview', 'error', 'uncaught exception', 2, { category: 'exception', url: 'https://preview.example/app.js', line: 12, column: 4, stack: 'Error: boom' });
  const third = log.add('vivari.process', 'error', 'build failed', 3, { category: 'process' });
  assert.equal(first.seq, 1);
  assert.equal(second.seq, 2);
  assert.equal(third.seq, 3);
  assert.deepEqual(log.query({ after: 2 }).map(entry => entry.seq), [3]);
  assert.equal(log.read({ after: 0 }).truncated, true);
  assert.equal(log.read({ after: 2 }).truncated, false);
  assert.equal(log.read({ after: 2 }).entries[0].source, 'vivari.process');
  assert.equal(log.stats.dropped, 1);
  log.clear();
  assert.equal(log.stats.dropped, 3);
  assert.equal(log.read({ after: 3 }).truncated, false, 'a cursor at the cleared sequence has not missed anything');
  assert.equal(log.read({ after: 0 }).truncated, true, 'a fresh reader must be told that cleared entries existed');
  assert.equal(log.read({ after: 1 }).truncated, true, 'a stale cursor must detect cleared entries');
  assert.equal(log.add('test', 'log', 'after clear').seq, 4, 'clearing a journal must not reset its sequence');
});

test('preview diagnostics bootstrap validates origin/session and parses without wildcard messaging', () => {
  const html = previewDiagnosticsScript({ session: '123e4567-e89b-12d3-a456-426614174000', parentOrigin: 'https://workspace.example', source: 'browser-preview' });
  const match = html.match(/^<script[^>]*>([\s\S]*)<\/script>$/);
  assert.ok(match, 'bootstrap is a self-contained script tag');
  assert.doesNotThrow(() => new Script(match[1]));
  assert.match(match[1], /postMessage\(data,cfg\.parentOrigin\)/);
  assert.doesNotMatch(match[1], /postMessage\([^;]*,\s*['"]\*['"]\s*\)/);
  for (const signal of ['unhandledrejection', 'securitypolicyviolation', 'XMLHttpRequest', 'window.fetch', 'Resource failed to load']) assert.ok(match[1].includes(signal), `captures ${signal}`);
  assert.throws(() => previewDiagnosticsScript({ session: 'not-a-session', parentOrigin: 'https://workspace.example' }), /session is invalid/);
  assert.throws(() => previewDiagnosticsScript({ session: '123e4567-e89b-12d3-a456-426614174000', parentOrigin: 'https://workspace.example/path' }), /exact HTTP\(S\) origin/);
  assert.throws(() => previewDiagnosticsScript({ session: '123e4567-e89b-12d3-a456-426614174000', parentOrigin: 'javascript:alert(1)' }), /exact HTTP\(S\) origin/);
});

test('Vivari adapter reports process lifecycle and merged VM output without changing process results', async () => {
  const events = new Map(), diagnostics = [];
  const vm = {
    fs: { mkdir: async () => {}, readdir: async () => [] },
    spawn: async (command, args) => {
      assert.equal(command, 'npm'); assert.deepEqual(args, ['run', 'build']);
      return {
        output: new ReadableStream({ start(controller) { controller.enqueue('Build failed: missing module\n'); controller.close(); } }),
        input: new WritableStream({ write() {} }),
        exit: Promise.resolve(1), kill() {}, resize() {},
      };
    },
    on: (name, listener) => { const group = events.get(name) ?? new Set(); group.add(listener); events.set(name, group); return () => group.delete(listener); },
    previewUrl: () => 'https://preview.example/', attachPreview: () => () => {}, teardown() {},
  };
  const runtime = new VivariRuntime(vm, '/apps/test', { onDiagnostic: event => diagnostics.push(event) });
  for (const listener of events.get('server-ready') ?? []) listener(4173);
  const result = await runtime.exec('npm', ['run', 'build']).wait();
  assert.equal(result.status, 'failed');
  assert.equal(result.exitCode, 1);
  assert.ok(diagnostics.some(event => event.category === 'runtime' && /adapter attached/.test(event.message)));
  assert.ok(diagnostics.some(event => event.category === 'server' && event.details.port === 4173));
  assert.ok(diagnostics.some(event => event.category === 'process' && event.message.includes('Build failed') && event.level === 'error'));
  assert.ok(diagnostics.some(event => event.category === 'process' && event.message === 'Vivari process exited' && event.details.exitCode === 1 && event.details.status === 'failed'));
  await runtime.dispose();
});

test('Vivari reports the actual npm entrypoint and preserves project cwd across process and shell launches', async () => {
  const files = new Map([
    ['/apps/test/package.json', JSON.stringify({ type: 'module', scripts: {
      build: 'node scripts/build.ts',
      start: 'cd server && node --experimental-strip-types index.ts',
    } })],
    ['/apps/test/scripts/build.ts', 'build fixture'],
    ['/apps/test/server/package.json', JSON.stringify({ type: 'module', scripts: { start: 'node index.js' } })],
    ['/apps/test/server/index.ts', 'source entrypoint'],
    ['/apps/test/server/index.js', 'stale compiled entrypoint'],
  ]);
  const calls = [], diagnostics = [], events = new Map();
  const vm = {
    fs: {
      mkdir: async () => {},
      readFile: async path => {
        if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        return files.get(path);
      },
      stat: async path => {
        if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        return { isFile: () => true };
      },
      readdir: async () => [],
    },
    spawn: async (command, args = [], options = {}) => {
      calls.push({ command, args, cwd: options.cwd });
      let finish;
      const exit = new Promise(resolve => { finish = resolve; });
      const output = command === 'sh'
        ? new ReadableStream({ start() {} })
        : new ReadableStream({ start(controller) { controller.close(); finish(0); } });
      return {
        output,
        input: new WritableStream({ write() {} }),
        exit,
        kill() { finish(-1); },
        resize() {},
      };
    },
    on: (name, listener) => {
      const group = events.get(name) ?? new Set();
      group.add(listener); events.set(name, group);
      return () => group.delete(listener);
    },
    previewUrl: () => 'https://preview.example/',
    attachPreview: () => () => {},
    teardown() {},
  };
  const runtime = new VivariRuntime(vm, '/apps/test', { onDiagnostic: event => diagnostics.push(event) });
  await runtime.exec('npm', ['run', 'build']).wait();
  await runtime.exec('npm', ['start']).wait();
  await new Promise(resolve => setTimeout(resolve, 0));

  const directStart = diagnostics.filter(event =>
    event.message === 'Vivari npm lifecycle script resolved from package.json' &&
    event.details.execution === 'process' && event.details.scriptName === 'start').at(-1);
  assert.equal(directStart.details.cwd, '/apps/test');
  assert.equal(directStart.details.scriptCommand, 'cd server && node --experimental-strip-types index.ts');
  assert.equal(directStart.details.scriptEntrypoint, 'index.ts');
  assert.equal(directStart.details.scriptEntrypointPath, '/apps/test/server/index.ts');
  assert.equal(directStart.details.scriptEntrypointExists, true);
  assert.equal(directStart.details.alternateEntrypointPath, '/apps/test/server/index.js');
  assert.equal(directStart.details.alternateEntrypointExists, true);
  assert.ok(calls.filter(call => call.command === 'npm').every(call => call.cwd === '/apps/test'),
    'build and start must receive the same absolute project cwd');

  // The package can still point to an older compiled file after a source edit.
  // Diagnostics must follow package.json instead of assuming the edited .ts file runs.
  files.set('/apps/test/package.json', JSON.stringify({ type: 'module', scripts: { start: 'cd server && node index.js' } }));
  await runtime.exec('npm', ['start']).wait();
  await new Promise(resolve => setTimeout(resolve, 0));
  const compiledStart = diagnostics.filter(event =>
    event.message === 'Vivari npm lifecycle script resolved from package.json' &&
    event.details.execution === 'process' && event.details.scriptName === 'start').at(-1);
  assert.equal(compiledStart.details.scriptEntrypointPath, '/apps/test/server/index.js');
  assert.equal(compiledStart.details.alternateEntrypointPath, '/apps/test/server/index.ts');
  assert.equal(compiledStart.details.alternateEntrypointExists, true);
  assert.equal(compiledStart.details.sourceFileMayDifferFromNpmStart, true);
  assert.equal(compiledStart.level, 'warn');

  const shell = await runtime.shell(80, 24, () => {});
  await shell.send('cd server && npm start\r');
  await new Promise(resolve => setTimeout(resolve, 0));
  const shellStart = diagnostics.filter(event =>
    event.message === 'Vivari npm lifecycle script resolved from package.json' &&
    event.details.execution === 'shell' && event.details.scriptName === 'start').at(-1);
  assert.equal(shellStart.details.cwd, '/apps/test/server');
  assert.equal(shellStart.details.scriptEntrypointPath, '/apps/test/server/index.js');
  assert.ok(calls.some(call => call.command === 'sh' && call.cwd === '/apps/test'),
    'interactive shell itself must start at the configured project root');

  await runtime.dispose();
});

test('production remote browser requires authentication and the package-managed egress policy', async () => {
  await assert.rejects(startBrowserServer({ production: true }), /requires an asynchronous per-session authenticate/);
  const auth = () => ({ userId: 'u', workspaceId: 'w', sessionId: 's' });
  await assert.rejects(startBrowserServer({ production: true, authenticate: auth }), /explicit origin allowlist/);
  await assert.rejects(startBrowserServer({ production: true, authenticate: auth, origins: [] }), /explicit origin allowlist/);
  await assert.rejects(startBrowserServer({ production: true, authenticate: auth, origins: ['https://app.example'], allowPrivate: true }), /cannot enable allowPrivate/);
  await assert.rejects(startBrowserServer({ production: true, authenticate: auth, origins: ['https://app.example'], host: '0.0.0.0' }), /must bind to loopback/);
  await assert.rejects(startBrowserServer({ authenticate: auth, egressProxy: { server: 'http://proxy.example:3128' } }), /custom egressProxy is unsupported/);
});


test('guest global postMessage cannot forge host runtime events', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/spoof.js', `postMessage({type:'listen',port:4555}); postMessage({type:'exit',code:0}); console.log('legitimate execution');`);
  const result = await r.exec('node', ['spoof.js']).wait();
  assert.equal(result.stdout, 'legitimate execution\n');
  assert.equal(result.status, 'completed');
  assert.deepEqual(r.inspect().ports, []);
  await r.dispose();
});


test('BrowserRuntime confines worker filesystem operations to /workspace', async () => {
  const r = await make();
  r.fs.writeFile('/outside.txt', 'host-side');
  r.fs.writeFile('/workspace/read-escape.js', "console.log(require('fs').existsSync('../../outside.txt'))");
  const read = await r.exec('node', ['read-escape.js']).wait();
  assert.equal(read.stdout, 'false\n');
  r.fs.writeFile('/workspace/write-escape.js', "require('fs').writeFileSync('../../outside-new.txt','no')");
  const write = await r.exec('node', ['write-escape.js']).wait();
  assert.equal(write.status, 'failed');
  assert.match(write.stderr, /escapes workspace/);
  assert.equal(r.fs.exists('/outside-new.txt'), false);
  assert.throws(() => { r.cwd = '/'; }, /escapes workspace/);
  await r.dispose();
});

test('concurrent worker writes detect stale workspace snapshots instead of silently overwriting', async () => {
  const r = await make();
  r.fs.writeFile('/workspace/shared.txt', 'initial');
  const firstSource = [
    "const http = require('http');",
    "const fs = require('fs');",
    "let server;",
    "server = http.createServer((req, res) => {",
    "  fs.writeFileSync('shared.txt', 'first');",
    "  res.end('first');",
    "  server.close();",
    "});",
    "server.listen(45556);",
  ].join('\n');
  const secondSource = [
    "const http = require('http');",
    "const fs = require('fs');",
    "let server;",
    "server = http.createServer((req, res) => {",
    "  fs.writeFileSync('shared.txt', 'second');",
    "  res.end('second');",
    "  server.close();",
    "});",
    "server.listen(45557);",
  ].join('\n');
  r.fs.writeFile('/workspace/first.js', firstSource);
  r.fs.writeFile('/workspace/second.js', secondSource);

  // Both workers take their snapshots and announce readiness before either writes.
  const first = r.exec('node', ['first.js']);
  const second = r.exec('node', ['second.js']);
  await Promise.all([r.waitForPort(45556), r.waitForPort(45557)]);

  assert.equal((await r.request(45556, '/')).body, 'first');
  const secondRequest = r.request(45557, '/').then(() => null, error => error);
  const [a, b] = await Promise.all([first.wait(), second.wait()]);
  const requestError = await secondRequest;

  assert.equal(a.status, 'completed');
  assert.equal(b.status, 'failed');
  assert.match(b.stderr, /workspace write conflict/);
  assert.ok(requestError instanceof Error);
  assert.equal(r.fs.readText('/workspace/shared.txt'), 'first');
  await r.dispose();
});
