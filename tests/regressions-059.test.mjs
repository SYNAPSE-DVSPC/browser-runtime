import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker, MessageChannel } from 'node:worker_threads';
import { BrowserRuntime, WorkerJsEngine, createRuntimeLifecycle } from '../dist/index.js';

const factory = main => {
  const channel = new MessageChannel();
  const source = "const {parentPort:p}=require('node:worker_threads');globalThis.postMessage=m=>p.postMessage(m);p.once('message',m=>{const port=m.port;(" + main + ")({post:m=>port.postMessage(m),on:f=>port.on('message',f)});});";
  const w = new Worker(source, { eval: true });
  w.postMessage({ port: channel.port2 }, [channel.port2]);
  return {
    post: m => channel.port1.postMessage(m),
    onMessage: f => channel.port1.on('message', f),
    onError: f => w.on('error', e => f(e.stack)),
    terminate: () => { channel.port1.close(); void w.terminate(); },
  };
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function withRuntime(t, files, options = {}) {
  const r = await BrowserRuntime.create({ engine: new WorkerJsEngine(factory), timeoutMs: 10_000, ...options });
  t.after(() => r.dispose());
  for (const [name, body] of Object.entries(files)) r.writeFile('/workspace/' + name, body);
  return r;
}
const json = JSON.stringify;
const okServer = "require('http').createServer((q,r)=>r.end('ok')).listen(3000)";

for (const [label, start] of [['plain', 'node s.js'], ['chained', 'echo boot && node s.js'], ['nested', 'npm run serve']]) {
  test('server started by npm outlives the npm timeout (' + label + ')', async t => {
    const r = await withRuntime(t, { 'package.json': json({ scripts: { start, serve: 'node s.js' } }), 's.js': okServer }, { npmTimeoutMs: 800 });
    const p = r.exec('npm', ['start']);
    await r.waitForPort(3000, 5000);
    await sleep(1600);
    assert.equal(p.status, 'running');
    assert.equal((await r.request(3000, '/')).body, 'ok');
  });
}
test('pending crypto.subtle work keeps the process alive', async t => {
  const script = "(async()=>{const k=await crypto.subtle.importKey('raw',new Uint8Array(8),'PBKDF2',false,['deriveBits']);await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new Uint8Array(8),iterations:1000000},k,256);console.log('done')})()";
  const r = await withRuntime(t, { 'a.js': script });
  assert.equal((await r.exec('node', ['a.js']).wait()).stdout, 'done\n');
});
test('pending WebAssembly instantiate work keeps the process alive', async t => {
  const script = "(async()=>{const bytes=new Uint8Array([0,97,115,109,1,0,0,0]);await WebAssembly.instantiate(bytes);console.log('wasm done')})()";
  const r = await withRuntime(t, { 'wasm.js': script });
  assert.equal((await r.exec('node', ['wasm.js']).wait()).stdout, 'wasm done\n');
});
test('body += chunk gives text (non-ASCII too) without Node Buffer', async t => {
  const r = await withRuntime(t, { 's.js': "globalThis.Buffer=undefined;require('http').createServer((q,r)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>r.end(b))}).listen(3000)" });
  r.exec('node', ['s.js']); await r.waitForPort(3000, 5000);
  const body = '{"name":"Ọlá ₦"}';
  assert.equal((await r.request(3000, '/', { method:'POST', body })).body, body);
});
test('"auto" and unset config values use detection', async t => {
  const pkg=json({dependencies:{express:'^5'}});
  const a=await withRuntime(t,{'package.json':pkg,'package-lock.json':'{}','browser-runtime.config.json':json({project:{framework:'auto',language:'auto'},runtime:{packageManager:'auto'}})});
  const c=await a.resolveConfig();
  assert.equal(c.project.framework,'express'); assert.notEqual(c.project.language,'auto'); assert.equal(c.runtime.packageManager,'npm');
  const b=await withRuntime(t,{'package.json':pkg,'package-lock.json':'{}'});
  assert.equal((await b.resolveConfig()).runtime.packageManager,'npm');
});
test('install() works with only a package.json', async t => {
  const r=await withRuntime(t,{'package.json':json({name:'x'})});
  assert.equal((await createRuntimeLifecycle(r,await r.resolveConfig()).install()).status,'completed');
});
test('chained package.json scripts run through the lifecycle', async t => {
  const r=await withRuntime(t,{'package.json':json({scripts:{build:'echo one && echo two'}})});
  const result=await createRuntimeLifecycle(r,await r.resolveConfig()).build();
  assert.equal(result.status,'completed'); assert.match(result.stdout,/one\s+two/);
});
test('start() fails fast when the service dies during the health check', async t => {
  const r=await withRuntime(t,{'c.js':"require('http').createServer(()=>process.exit(1)).listen(3000)",'browser-runtime.config.json':json({commands:{dev:'node c.js'},preview:{port:3000,healthcheck:{timeout:8000}}})});
  const began=Date.now();
  await assert.rejects(createRuntimeLifecycle(r,await r.resolveConfig()).start());
  assert.ok(Date.now()-began<3000,'took '+(Date.now()-began)+' ms');
});
test('default Browser Runtime gives an actionable Express 4/5 capability error', async t => {
  const r=await withRuntime(t,{'package.json':json({dependencies:{express:'^5.0.0'}}),'server.js':"const express=require('express');const app=express();app.listen(3000);"});
  const result=await r.exec('node',['server.js']).wait();
  assert.equal(result.status,'failed');
  assert.match(result.stderr,/Express 4 and 5 are not supported by the default Browser Runtime engine/);
  assert.match(result.stderr,/VivariRuntime/);
});
