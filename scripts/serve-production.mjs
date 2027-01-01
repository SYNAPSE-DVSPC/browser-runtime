import http from 'node:http';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(root, 'build', 'site');
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);

const publicPages = new Set([
  '/', '/index.html', '/product.html', '/journey.html', '/team.html',
  '/security.html', '/docs.html', '/404.html',
  '/workspace/', '/workspace/index.html',
]);
const fixedWorkspaceAssets = new Set([
  '/workspace/assets/workspace.js',
  '/workspace/assets/workspace.css',
  '/workspace/assets/xterm.css',
  '/workspace/assets/monaco-worker-bootstrap.js',
  '/workspace/assets/third-party-licenses.txt',
]);

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.wasm', 'application/wasm'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
]);

function resolvePublicFile(route) {
  if (route === '/workspace') route = '/workspace/';
  if (!publicPages.has(route) && !route.startsWith('/assets/')) {
    const isFixedAsset = fixedWorkspaceAssets.has(route);
    const isMonacoAsset = route.startsWith('/workspace/assets/vs/');
    const isPublicDoc = route.startsWith('/docs/public/');
    if (!isFixedAsset && !isMonacoAsset && !isPublicDoc) return null;
  }
  const decoded = route;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.some(segment => segment === '.' || segment === '..' || segment.startsWith('.'))) return null;
  if (decoded.includes('\\') || decoded.includes('\0') || decoded.endsWith('.map') || decoded.endsWith('.ts')) return null;
  const relative = route === '/' ? 'index.html'
    : route === '/workspace/' ? 'workspace/index.html'
    : decoded.replace(/^\//, '');
  const file = path.resolve(publicRoot, relative);
  if (!file.startsWith(publicRoot + path.sep)) return null;
  return file;
}

function headers(res, route) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (route.startsWith('/workspace')) {
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://registry.npmjs.org; worker-src 'self' blob:; frame-src 'self'");
  } else {
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'");
  }
  res.setHeader('Cache-Control', route.endsWith('.html') || route === '/' || route === '/workspace/' ? 'no-cache' : 'public, max-age=3600');
}

const server = http.createServer(async (req, res) => {
  let route;
  try {
    route = new URL(req.url || '/', 'http://localhost').pathname;
    route = decodeURIComponent(route);
  } catch {
    res.writeHead(400); res.end('Bad request'); return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }); res.end('Method not allowed'); return;
  }
  if (route === '/workspace') {
    res.writeHead(308, { Location: '/workspace/' }); res.end(); return;
  }
  const file = resolvePublicFile(route);
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end('Not found'); return;
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('Not a file');
    headers(res, route);
    res.setHeader('Content-Type', mime.get(path.extname(file).toLowerCase()) || 'application/octet-stream');
    res.setHeader('Content-Length', info.size);
    res.writeHead(200);
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

server.listen(port, host, () => {
  console.log(`Browser Runtime public website listening on ${host}:${port}`);
  console.log('Serving only the curated build/site output; workspace source and node_modules are not public.');
});
