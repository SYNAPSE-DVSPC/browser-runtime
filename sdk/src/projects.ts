import { previewHook } from './devtools.js';
export interface Project { run: string; open: string; files: Record<string, string> }
const pkg = (dependencies: object, devDependencies: object = {}) => JSON.stringify({ private: true, type: 'module', scripts: { dev: 'vite' }, dependencies, devDependencies }, null, 2);
const web = (entry: string, open: string, deps: object, plugin: [string, string, string] | null, files: Record<string, string>): Project => {
  const devDependencies: Record<string, string> = { vite: '^8.0.0' }, config: Record<string, string> = {};
  if (plugin) {
    const [binding, from, version] = plugin;
    devDependencies[from] = version;
    config['vite.config.js'] = `import ${binding} from '${from}';\nexport default { plugins: [${binding.replace(/[{} ]/g, '')}()] };\n`;
  }
  return { run: 'npm run dev', open, files: { 'package.json': pkg(deps, devDependencies), ...config, 'index.html': `<div id="app"></div>\n${previewHook}\n<script type="module" src="/${entry}"></script>\n`, ...files } };
};
const api = (deps: object, code: string): Project => ({ run: 'node server.js', open: 'server.js', files: { 'package.json': pkg(deps), 'server.js': code } });
/** Starters for VivariRuntime. */
export const projects: Record<string, Project> = {
  react: web('main.jsx', 'App.jsx', { react: '^19.0.0', 'react-dom': '^19.0.0' }, ['plugin', '@vitejs/plugin-react', '^6.0.0'], {
    'main.jsx': "import { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\ncreateRoot(document.getElementById('app')).render(<App />);\n",
    'App.jsx': "import { useState } from 'react';\n\nexport default function App() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>Count {n}</button>;\n}\n",
  }),
  vue: web('main.js', 'App.vue', { vue: '^3.5.0' }, ['plugin', '@vitejs/plugin-vue', '^6.0.0'], {
    'main.js': "import { createApp } from 'vue';\nimport App from './App.vue';\ncreateApp(App).mount('#app');\n",
    'App.vue': '<script setup>\nimport { ref } from \'vue\';\nconst n = ref(0);\n</script>\n\n<template><button @click="n++">Count {{ n }}</button></template>\n',
  }),
  svelte: web('main.js', 'App.svelte', { svelte: '^5.0.0' }, ['{ svelte }', '@sveltejs/vite-plugin-svelte', '^7.0.0'], {
    'main.js': "import { mount } from 'svelte';\nimport App from './App.svelte';\nmount(App, { target: document.getElementById('app') });\n",
    'App.svelte': '<script>\n  let n = $state(0);\n</script>\n\n<button onclick={() => n++}>Count {n}</button>\n',
  }),
  solid: web('main.jsx', 'App.jsx', { 'solid-js': '^1.9.0' }, ['plugin', 'vite-plugin-solid', '^2.11.0'], {
    'main.jsx': "import { render } from 'solid-js/web';\nimport App from './App.jsx';\nrender(() => <App />, document.getElementById('app'));\n",
    'App.jsx': "import { createSignal } from 'solid-js';\n\nexport default function App() {\n  const [n, setN] = createSignal(0);\n  return <button onClick={() => setN(n() + 1)}>Count {n()}</button>;\n}\n",
  }),
  preact: web('main.jsx', 'App.jsx', { preact: '^10.0.0' }, ['plugin', '@preact/preset-vite', '^2.0.0'], {
    'main.jsx': "import { render } from 'preact';\nimport App from './App.jsx';\nrender(<App />, document.getElementById('app'));\n",
    'App.jsx': "import { useState } from 'preact/hooks';\n\nexport default function App() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>Count {n}</button>;\n}\n",
  }),
  lit: web('main.js', 'main.js', { lit: '^3.0.0' }, null, {
    'main.js': "import { LitElement, html } from 'lit';\n\ncustomElements.define('x-app', class extends LitElement {\n  static properties = { n: {} };\n  constructor() { super(); this.n = 0; }\n  render() { return html`<button @click=${() => this.n++}>Count ${this.n}</button>`; }\n});\ndocument.getElementById('app').append(document.createElement('x-app'));\n",
  }),
  graphql: api({ 'graphql-yoga': '^5.0.0', graphql: '^16.0.0' }, "import { createServer } from 'node:http';\nimport { createSchema, createYoga } from 'graphql-yoga';\nconst schema = createSchema({ typeDefs: 'type Query { hello: String }', resolvers: { Query: { hello: () => 'hello from graphql' } } });\ncreateServer(createYoga({ schema, graphiql: false })).listen(3000);\n"),
  socketio: api({ 'socket.io': '^4.0.0' }, "import { createServer } from 'node:http';\nimport { Server } from 'socket.io';\nconst server = createServer((req, res) => {\n  res.setHeader('content-type', 'text/html');\n  res.end(`<h1 id=\"o\">connecting</h1><script src=\"socket.io/socket.io.js\"></script><script>io().on('hi', m => o.textContent = m);</script>`);\n});\nnew Server(server).on('connection', s => s.emit('hi', 'hello from socketio'));\nserver.listen(3000);\n"),
  'express-sqlite': api({ express: '^5.0.0', 'sql.js': '^1.0.0' }, "import express from 'express';\nimport initSqlJs from 'sql.js';\nconst db = new (await initSqlJs()).Database();\ndb.run(\"create table t(msg); insert into t values ('hello from sqlite')\");\nexpress().get('/', (req, res) => res.send(db.exec('select msg from t')[0].values[0][0])).listen(3000);\n"),
  express: api({ express: '^5.0.0' }, "import express from 'express';\nexpress().get('/', (req, res) => res.send('hello from express')).listen(3000);\n"),
  fastify: api({ fastify: '^5.0.0' }, "import Fastify from 'fastify';\nconst app = Fastify();\napp.get('/', async () => 'hello from fastify');\nawait app.listen({ port: 3000 });\n"),
  koa: api({ koa: '^3.0.0' }, "import Koa from 'koa';\nconst app = new Koa();\napp.use(ctx => { ctx.body = 'hello from koa'; });\napp.listen(3000);\n"),
  hono: api({ hono: '^4.0.0', '@hono/node-server': '^1.0.0' }, "import { serve } from '@hono/node-server';\nimport { Hono } from 'hono';\nconst app = new Hono();\napp.get('/', c => c.text('hello from hono'));\nserve({ fetch: app.fetch, port: 3000 });\n"),
};
