import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { connect } from 'node:net';
import { createPrivateNetworkEgressProxy, isPublicAddress } from '../server/egress-proxy.mjs';

test('public-address filter rejects private and special-use IPv4 and IPv6 ranges', () => {
  for (const address of [
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254',
    '172.16.0.1', '192.0.2.1', '192.168.1.1', '198.51.100.1',
    '203.0.113.1', '168.63.129.16', '224.0.0.1', '255.255.255.255', '::', '::1',
    '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '2001:db8::1',
    '2002:7f00:1::1', '3fff::1',
  ]) assert.equal(isPublicAddress(address), false, address + ' must not be globally routable');
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('1.1.1.1'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  assert.equal(isPublicAddress('2001:4860:4860::8888'), true);
});

test('egress proxy denies private destinations for HTTP, CONNECT and WebSocket', async () => {
  const proxy = await createPrivateNetworkEgressProxy();
  try {
    const httpResult = await new Promise((resolve, reject) => {
      const outgoing = request({
        host: '127.0.0.1', port: proxy.port,
        path: 'http://127.0.0.1:80/private',
        headers: { host: '127.0.0.1' },
      }, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body }));
      });
      outgoing.on('error', reject);
      outgoing.end();
    });
    assert.equal(httpResult.status, 403);
    assert.match(httpResult.body, /Blocked by Browser Runtime/);

    const connectResult = await new Promise((resolve, reject) => {
      const socket = connect(proxy.port, '127.0.0.1');
      let response = '';
      socket.setEncoding('utf8');
      socket.on('data', chunk => { response += chunk; });
      socket.on('error', reject);
      socket.on('close', () => resolve(response));
      socket.on('connect', () => socket.write('CONNECT 127.0.0.1:443 HTTP/1.1\r\nHost: 127.0.0.1:443\r\n\r\n'));
    });
    assert.match(connectResult, /^HTTP\/1\.1 403 Forbidden/);

    const upgradeResult = await new Promise((resolve, reject) => {
      const outgoing = request({
        host: '127.0.0.1', port: proxy.port,
        path: 'ws://127.0.0.1:80/socket',
        headers: { host: '127.0.0.1', connection: 'Upgrade', upgrade: 'websocket' },
      }, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body }));
      });
      outgoing.on('error', reject);
      outgoing.end();
    });
    assert.equal(upgradeResult.status, 403);
  } finally {
    await proxy.close();
  }
});
