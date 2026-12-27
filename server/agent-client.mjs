// Node client for AI agents: drive and debug a remote browser session.
import WebSocket from 'ws';

export async function connectAgent(url, token, { commandTimeoutMs = 30_000, timeoutMs = 5_000 } = {}) {
  if (typeof url !== 'string' || !/^wss?:\/\//i.test(url)) throw new TypeError('url must be a ws:// or wss:// URL');
  if (typeof token !== 'string' || token.length === 0 || token.length > 8192) throw new TypeError('token must be a non-empty string of at most 8192 characters');
  for (const [name, value] of Object.entries({ commandTimeoutMs, timeoutMs })) if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive integer`);
  const ws = new WebSocket(url), pending = new Map();
  let id = 0, closed = false, authenticated = false;
  const rejectAll = error => {
    for (const [key, item] of pending) { clearTimeout(item.timer); item.reject(error); pending.delete(key); }
  };
  const opened = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('WebSocket connection timed out')); }, timeoutMs);
    ws.once('open', () => { clearTimeout(timer); resolve(); });
    ws.once('error', error => { clearTimeout(timer); reject(error); });
  });
  ws.on('message', raw => {
    let message; try { message = JSON.parse(raw.toString()); } catch { return; }
    if (message.type === 'authenticated') { authenticated = true; return; }
    // The server uses uncorrelated protocol errors for malformed messages and
    // session-level failures. Do not leave command promises pending until their
    // timers expire when one of those errors is received.
    if (message.type === 'error') {
      rejectAll(new Error(typeof message.message === 'string' ? message.message : 'remote browser protocol error'));
      return;
    }
    if (message.type !== 'result') return;
    const item = pending.get(message.id); if (!item) return;
    clearTimeout(item.timer); pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error)); else item.resolve(message.value);
  });
  ws.on('close', (code, reason) => {
    closed = true;
    rejectAll(new Error('remote browser closed: ' + (reason?.toString() || code)));
  });
  ws.on('error', error => { closed = true; rejectAll(error); });
  try { await opened; }
  catch (error) { try { ws.terminate(); } catch { /* connection cleanup */ } throw error; }
  if (closed) { try { ws.terminate(); } catch { /* connection cleanup */ } throw new Error('remote browser closed before authentication'); }
  const authPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', checkMessage); ws.close(4001, 'authentication timeout'); reject(new Error('remote browser authentication timed out')); }, timeoutMs);
    const checkMessage = () => {
      if (authenticated) { clearTimeout(timer); ws.off('message', checkMessage); resolve(); }
      else if (closed) { clearTimeout(timer); ws.off('message', checkMessage); reject(new Error('remote browser authentication failed')); }
    };
    ws.on('message', checkMessage);
  });
  try { ws.send(JSON.stringify({ token })); } catch (error) { ws.close(); throw error; }
  try { await authPromise; } catch (error) { ws.close(); throw error; }
  const command = (cmd, args) => {
    if (!authenticated || closed || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('remote browser is not authenticated or is disconnected'));
    return new Promise((resolve, reject) => {
      const requestId = ++id;
      const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`remote browser command ${cmd} timed out`)); }, commandTimeoutMs);
      pending.set(requestId, { resolve, reject, timer });
      // The Browser service validates args as an object even for commands
      // that take no parameters (snapshot, screenshot, logs, etc.).
      try { ws.send(JSON.stringify({ type: 'devtools', id: requestId, cmd, args: args ?? {} }), error => {
        if (error) { clearTimeout(timer); pending.delete(requestId); reject(error); }
      }); } catch (error) { clearTimeout(timer); pending.delete(requestId); reject(error); }
    });
  };
  return { command, close: () => { if (!closed) ws.close(); rejectAll(new Error('remote browser client closed')); } };
}
