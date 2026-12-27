const server = (client: string) => `const http = require('http');
const js = require('bundler').bundle('./${client}');
http.createServer((req, res) => {
  if (req.url === '/bundle.js') { res.setHeader('content-type', 'text/javascript'); return res.end(js); }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><div id="root"></div><script src="bundle.js"></script>');
}).listen(3000);
`;
const pkg = (file: string, dependencies = {}, watch = false) => JSON.stringify({ scripts: { start: 'node ' + (watch ? '--watch ' : '') + file }, dependencies }, null, 2);
export const templates: Record<string, Record<string, string>> = {
  vanilla: { 'package.json': pkg('server.js', {}, true), 'server.js': "require('http').createServer((req, res) => res.end('vanilla ok')).listen(3000);\n" },
  typescript: { 'package.json': pkg('server.ts', {}, true), 'server.ts': "import { createServer } from 'http';\nconst body: string = 'typescript ok';\ncreateServer((_req: unknown, res: any) => res.end(body)).listen(3000);\n" },
  react: {
    'package.json': pkg('server.js', { react: '^19.0.0', 'react-dom': '^19.0.0' }, true), 'server.js': server('client.tsx'),
    'client.tsx': "import { useState } from 'react';\nimport { createRoot } from 'react-dom/client';\n\nfunction App() {\n  const [n, setN] = useState<number>(0);\n  return <button onClick={() => setN(n + 1)}>Clicked {n} times</button>;\n}\ncreateRoot(document.getElementById('root')!).render(<App />);\n",
  },
  vue: {
    'package.json': pkg('server.js', { vue: '^3.5.0' }, true), 'server.js': server('client.ts'),
    'client.ts': "import { createApp, h, ref } from 'vue';\n\ncreateApp({\n  setup() {\n    const n = ref(0);\n    return () => h('button', { onClick: () => n.value++ }, `Clicked ${n.value} times`);\n  },\n}).mount('#root');\n",
  },
};
