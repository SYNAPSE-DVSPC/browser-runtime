import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { connect, isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

const deniedDomains = ['.localhost', '.local', '.internal', '.home.arpa'];

function ipv6Bytes(input) {
  let value = String(input).toLowerCase().split('%')[0];
  if (value.includes('.')) {
    const colon = value.lastIndexOf(':');
    const octets = value.slice(colon + 1).split('.').map(Number);
    if (octets.length !== 4 || octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    value = value.slice(0, colon + 1) + high + ':' + low;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const groups = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    const number = Number.parseInt(group, 16);
    bytes[index * 2] = number >> 8;
    bytes[index * 2 + 1] = number & 255;
  });
  return bytes;
}

/** Return true only for globally routable unicast addresses. */
export function isPublicAddress(address) {
  const value = String(address).toLowerCase().split('%')[0];
  const family = isIP(value);
  if (family === 4) {
    const octets = value.split('.').map(Number);
    const number = octets.reduce((total, octet) => total * 256 + octet, 0);
    const ranges = [
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['168.63.129.16', 32], ['168.63.129.16', 32],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
      ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
      ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
    ];
    return !ranges.some(([base, bits]) => {
      const baseNumber = String(base).split('.').map(Number).reduce((total, octet) => total * 256 + octet, 0);
      const size = 2 ** (32 - Number(bits));
      return number >= baseNumber && number < baseNumber + size;
    });
  }
  if (family === 6) {
    const bytes = ipv6Bytes(value);
    if (!bytes) return false;
    // Restrict IPv6 to global-unicast 2000::/3 and reject special-use blocks.
    if ((bytes[0] & 0xe0) !== 0x20) return false;
    if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] <= 0x01) return false; // 2001::/23
    if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return false; // 2001:db8::/32
    if (bytes[0] === 0x20 && bytes[1] === 0x02) return false; // 2002::/16 (6to4)
    if (bytes[0] === 0x3f && bytes[1] === 0xff && (bytes[2] & 0xf0) === 0) return false; // 3fff::/20
    return true;
  }
  return false;
}

async function resolveTarget(hostname, allowPrivate) {
  const host = String(hostname).replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host) throw new Error('empty destination host');
  if (!allowPrivate && deniedDomains.some(suffix => host === suffix.slice(1) || host.endsWith(suffix))) {
    throw new Error('non-public destination is blocked');
  }
  const family = isIP(host);
  const records = family ? [{ address: host, family }] : await lookup(host, { all: true, verbatim: true });
  if (!records.length) throw new Error('destination did not resolve');
  if (!allowPrivate && records.some(record => !isPublicAddress(record.address))) {
    throw new Error('private or special-use destination is blocked');
  }
  // Pin the socket to the exact address returned by this lookup to avoid DNS rebinding.
  return records[0];
}

function parseUrl(raw, protocols) {
  const url = new URL(raw);
  if (!protocols.includes(url.protocol) || url.username || url.password || url.hash) throw new Error('unsupported proxy destination');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port || (url.protocol === 'https:' || url.protocol === 'wss:' ? 443 : 80));
  if (!hostname || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid proxy destination');
  return { url, hostname, port };
}

function denyHttp(response) {
  if (response.destroyed) return;
  response.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
  response.end('<!doctype html><title>Blocked by Browser Runtime</title><h1>Blocked by Browser Runtime</h1><p>This destination is not publicly routable.</p>');
}

function denySocket(socket) {
  if (!socket.destroyed) socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
}

function targetHeaders(request, target) {
  const headers = { ...request.headers };
  delete headers['proxy-connection'];
  delete headers['proxy-authorization'];
  headers.host = target.url.host;
  return headers;
}

async function handleHttp(request, response, allowPrivate) {
  let target, resolved;
  try {
    target = parseUrl(request.url, ['http:']);
    resolved = await resolveTarget(target.hostname, allowPrivate);
  } catch {
    denyHttp(response);
    return;
  }
  const upstream = httpRequest({
    hostname: resolved.address, family: resolved.family, port: target.port,
    method: request.method, path: target.url.pathname + target.url.search,
    headers: targetHeaders(request, target), agent: false,
  }, remote => {
    response.writeHead(remote.statusCode || 502, remote.statusMessage, remote.headers);
    remote.pipe(response);
  });
  upstream.on('error', () => {
    if (!response.headersSent) { response.writeHead(502, { Connection: 'close' }); response.end('Bad Gateway'); }
    else response.destroy();
  });
  request.on('aborted', () => upstream.destroy());
  response.on('close', () => upstream.destroy());
  request.pipe(upstream);
}

async function handleConnect(request, client, head, allowPrivate) {
  let target, resolved;
  try {
    target = parseUrl('http://' + request.url, ['http:']);
    if (target.url.pathname !== '/' || target.url.search) throw new Error('invalid CONNECT authority');
    resolved = await resolveTarget(target.hostname, allowPrivate);
  } catch {
    denySocket(client);
    return;
  }
  const upstream = connect({ host: resolved.address, family: resolved.family, port: target.port });
  upstream.once('connect', () => {
    if (client.destroyed) { upstream.destroy(); return; }
    client.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: BrowserRuntime\r\n\r\n');
    if (head.length) upstream.write(head);
    client.pipe(upstream);
    upstream.pipe(client);
  });
  upstream.once('error', () => {
    if (!client.destroyed) client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  client.once('error', () => upstream.destroy());
  client.once('close', () => upstream.destroy());
}

async function handleUpgrade(request, client, head, allowPrivate) {
  let target, resolved;
  try {
    target = parseUrl(request.url, ['ws:', 'http:']);
    resolved = await resolveTarget(target.hostname, allowPrivate);
  } catch {
    denySocket(client);
    return;
  }
  const headers = targetHeaders(request, { url: { host: target.url.host } });
  const upstream = httpRequest({
    hostname: resolved.address, family: resolved.family, port: target.port,
    method: request.method, path: target.url.pathname + target.url.search,
    headers, agent: false,
  });
  upstream.on('upgrade', (remote, socket, upstreamHead) => {
    let block = 'HTTP/1.1 ' + (remote.statusCode || 101) + ' ' + (remote.statusMessage || 'Switching Protocols') + '\r\n';
    const raw = remote.rawHeaders || [];
    for (let index = 0; index < raw.length; index += 2) block += raw[index] + ': ' + raw[index + 1] + '\r\n';
    client.write(block + '\r\n');
    if (upstreamHead.length) client.write(upstreamHead);
    if (head.length) socket.write(head);
    client.pipe(socket);
    socket.pipe(client);
  });
  upstream.on('response', remote => {
    client.write('HTTP/1.1 ' + (remote.statusCode || 502) + ' ' + (remote.statusMessage || 'Bad Gateway') + '\r\n');
    for (let index = 0; index < remote.rawHeaders.length; index += 2) client.write(remote.rawHeaders[index] + ': ' + remote.rawHeaders[index + 1] + '\r\n');
    client.write('\r\n');
    remote.pipe(client);
  });
  upstream.on('error', () => {
    if (!client.destroyed) client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  client.once('close', () => upstream.destroy());
  upstream.end();
}

/** Create a loopback-only HTTP proxy; every request, tunnel and WebSocket is checked. */
export async function createPrivateNetworkEgressProxy({ host = '127.0.0.1', port = 0, allowPrivate = false } = {}) {
  if (!['127.0.0.1', '::1'].includes(host)) throw new Error('egress proxy must bind to loopback');
  const server = createHttpServer((request, response) => { void handleHttp(request, response, allowPrivate); });
  server.on('connect', (request, socket, head) => { void handleConnect(request, socket, head, allowPrivate); });
  server.on('upgrade', (request, socket, head) => { void handleUpgrade(request, socket, head, allowPrivate); });
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('failed to bind egress proxy');
  const displayHost = address.address.includes(':') ? '[' + address.address + ']' : address.address;
  return {
    url: 'http://' + displayHost + ':' + address.port,
    port: address.port,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(() => resolve()));
    },
  };
}
