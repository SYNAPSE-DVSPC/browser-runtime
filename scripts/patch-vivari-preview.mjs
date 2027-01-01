#!/usr/bin/env node
import fs from 'node:fs';

const file = process.argv[2];
if (!file) throw new Error('usage: node scripts/patch-vivari-preview.mjs <path-to-vivari-sw.js>');
const source = fs.readFileSync(file, 'utf8');
const marker = '/* BROWSER_RUNTIME_DIAGNOSTICS_V1 */';
if (!source.includes('function injectWsShim(')) throw new Error('Vivari preview Service Worker does not expose the expected injectWsShim response hook; refusing to patch an unknown vendor implementation.');
if (source.includes(marker)) {
  console.log('Vivari preview diagnostics already installed.');
  process.exit(0);
}

const bootstrap = String.raw`<script data-browser-runtime-diagnostics-v1>(function(){
  try {
    if (window.__browserRuntimeDiagnostics) return;
    var diagnosticState = { source: 'preview', initialized: false, connected: false, posted: 0, pending: 0, preHandshakeDropped: 0, consoleCalls: 0, errorEvents: 0, wrappedConsole: [], bootstrapError: null };
    Object.defineProperty(window, '__browserRuntimeDiagnostics', { value: diagnosticState });
    var targetOrigin = '', session = '', sequence = 0;
    var pendingDiagnostics = [], maxPendingDiagnostics = 100;
    function redact(value) {
      return String(value == null ? '' : value)
        .replace(/\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret|client[_-]?secret|authorization)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]')
        .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]');
    }
    function safeUrl(value) {
      try {
        var url = new URL(String(value || location.href), location.href);
        url.username = ''; url.password = '';
        Array.from(url.searchParams.keys()).forEach(function(key) {
          if (/token|secret|password|auth|key|code|session/i.test(key)) url.searchParams.set(key, '[redacted]');
        });
        return url.href.slice(0, 2048);
      } catch (_) { return redact(value).slice(0, 2048); }
    }
    function describe(value) {
      if (value instanceof Error) return { name: value.name, message: redact(value.message).slice(0, 2000), stack: redact(value.stack || '').slice(0, 8000) };
      if (typeof value === 'string') return redact(value).slice(0, 3000);
      if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
      try {
        if (Array.isArray(value)) return value.slice(0, 20).map(describe);
        if (typeof value === 'object') {
          var out = {};
          Object.keys(value).slice(0, 30).forEach(function(key) {
            if (/authorization|cookie|password|secret|token|credential/i.test(key)) { out[key] = '[redacted]'; return; }
            var descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) out[key] = describe(descriptor.value);
          });
          return out;
        }
      } catch (_) { return '[unavailable]'; }
      return redact(value).slice(0, 1000);
    }
    function deliver(payload) {
      if (!targetOrigin || !session) {
        if (pendingDiagnostics.length >= maxPendingDiagnostics) {
          pendingDiagnostics.shift();
          diagnosticState.preHandshakeDropped++;
        }
        pendingDiagnostics.push(payload);
        diagnosticState.pending = pendingDiagnostics.length;
        return;
      }
      try {
        payload.session = session;
        parent.postMessage(payload, targetOrigin);
        diagnosticState.posted++;
      } catch (_) { /* logging must never change app behavior */ }
    }
    function send(level, category, message, extra) {
      try {
        var payload = {
          type: 'browser-runtime-diagnostic', version: 1,
          id: 'vivari-' + (++sequence), at: Date.now(), level: level, category: category,
          source: 'preview', message: redact(message).slice(0, 4000),
          url: safeUrl(location.href)
        };
        if (extra) Object.keys(extra).forEach(function(key) { payload[key] = extra[key]; });
        if (JSON.stringify(payload).length > 14000) {
          payload.stack = typeof payload.stack === 'string' ? payload.stack.slice(0, 4000) : undefined;
          payload.details = '[details omitted]';
          payload.message = payload.message.slice(0, 2000);
        }
        deliver(payload);
      } catch (_) { /* logging must never change app behavior */ }
    }
    addEventListener('message', function(event) {
      var data = event.data;
      if (event.source !== parent || event.origin === 'null' ||
          data == null || data.type !== 'browser-runtime-diagnostics-handshake' ||
          data.version !== 1 || typeof data.session !== 'string' ||
          !/^[a-z0-9._-]{8,128}$/i.test(data.session)) return;
      targetOrigin = event.origin;
      session = data.session;
      diagnosticState.connected = true;
      var queuedDiagnostics = pendingDiagnostics.splice(0);
      diagnosticState.pending = 0;
      queuedDiagnostics.forEach(deliver);
      if (diagnosticState.preHandshakeDropped) {
        send('warn', 'lifecycle', 'Some startup diagnostics were dropped before the IDE connected', {
          details: { dropped: diagnosticState.preHandshakeDropped }
        });
      }
      send('info', 'lifecycle', 'Vivari preview diagnostic channel connected');
    });
    ['debug', 'log', 'info', 'warn', 'error', 'trace', 'assert', 'table'].forEach(function(method) {
      var native = console[method];
      if (typeof native !== 'function') return;
      try {
        console[method] = function() {
          diagnosticState.consoleCalls++;
          var args = Array.prototype.slice.call(arguments);
          try { Reflect.apply(native, console, args); } catch (_) {}
          if (method === 'assert' && args[0]) return;
          var values = method === 'assert' ? args.slice(1) : args;
          var level = method === 'error' || method === 'assert' ? 'error' :
            method === 'warn' ? 'warn' : method === 'debug' ? 'debug' : method === 'info' ? 'info' : 'log';
          var details = values.slice(0, 12).map(describe);
          var error = values.find(function(value) { return value instanceof Error; });
          send(level, 'console', values.map(function(value) {
            if (typeof value === 'string') return redact(value);
            if (value instanceof Error) return redact(value.stack || value.message);
            try { return JSON.stringify(describe(value)); } catch (_) { return '[unprintable]'; }
          }).join(' '), { details: details, stack: error && error.stack ? redact(error.stack).slice(0, 8000) : undefined });
        };
        diagnosticState.wrappedConsole.push(method);
      } catch (_) { /* read-only console method */ }
    });
    addEventListener('error', function(event) {
      diagnosticState.errorEvents++;
      var target = event.target;
      if (target && target !== window) {
        var url = target.src || target.href || '';
        send('error', 'resource', 'Resource failed to load' + (url ? ': ' + safeUrl(url) : ''), {
          url: safeUrl(url || location.href), details: { tag: target.tagName || 'unknown' }
        });
        return;
      }
      var error = event.error;
      send('error', 'exception', event.message || (error && error.message) || 'Uncaught browser exception', {
        url: safeUrl(event.filename || location.href),
        line: Number.isSafeInteger(event.lineno) && event.lineno > 0 ? event.lineno : undefined,
        column: Number.isSafeInteger(event.colno) && event.colno > 0 ? event.colno : undefined,
        stack: error && error.stack ? redact(error.stack).slice(0, 8000) : undefined
      });
    }, true);
    addEventListener('unhandledrejection', function(event) {
      var reason = describe(event.reason);
      send('error', 'unhandled-rejection', typeof reason === 'string' ? reason : JSON.stringify(reason), { details: reason });
    });
    addEventListener('securitypolicyviolation', function(event) {
      send('warn', 'csp', 'Content Security Policy blocked ' + (event.violatedDirective || 'a resource'), {
        url: safeUrl(event.blockedURI || location.href),
        details: { directive: event.violatedDirective, disposition: event.disposition, sourceFile: safeUrl(event.sourceFile || location.href), line: event.lineNumber }
      });
    });
    var nativeFetch = window.fetch;
    if (typeof nativeFetch === 'function') {
      window.fetch = function(input, init) {
        var url = typeof input === 'string' || input instanceof URL ? String(input) : (input && input.url) || '';
        var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        return Reflect.apply(nativeFetch, this, arguments).then(function(response) {
          if (response.status >= 400) send(response.status >= 500 ? 'error' : 'warn', 'network',
            method + ' ' + safeUrl(url) + ' returned HTTP ' + response.status,
            { url: safeUrl(url), details: { method: method, status: response.status } });
          return response;
        }, function(error) {
          send('error', 'network', method + ' ' + safeUrl(url) + ' failed: ' + (error && error.message || error),
            { url: safeUrl(url), details: { method: method } });
          throw error;
        });
      };
    }
    var xhrMeta = new WeakMap(), xhrOpen = XMLHttpRequest.prototype.open, xhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
      xhrMeta.set(this, { method: String(method || 'GET').toUpperCase(), url: safeUrl(url) });
      return Reflect.apply(xhrOpen, this, arguments);
    };
    XMLHttpRequest.prototype.send = function() {
      var xhr = this, meta = xhrMeta.get(xhr) || { method: 'GET', url: location.href };
      xhr.addEventListener('loadend', function() {
        if (xhr.status >= 400) send(xhr.status >= 500 ? 'error' : 'warn', 'network',
          meta.method + ' ' + meta.url + ' returned HTTP ' + xhr.status,
          { url: meta.url, details: { method: meta.method, status: xhr.status } });
      }, { once: true });
      xhr.addEventListener('error', function() {
        send('error', 'network', meta.method + ' ' + meta.url + ' failed at network layer',
          { url: meta.url, details: { method: meta.method } });
      }, { once: true });
      return Reflect.apply(xhrSend, this, arguments);
    };
    diagnosticState.initialized = true;
    send('info', 'lifecycle', 'Vivari browser diagnostics installed');
  } catch (error) {
    try { if (diagnosticState) diagnosticState.bootstrapError = error && error.name ? String(error.name).slice(0, 80) : 'InitializationError'; } catch (_) {}
    /* optional diagnostics are never allowed to break preview startup */
  }
})();</script>`;

const anchor = '  const tag =\n    flag +\n';
if (!source.includes(anchor)) throw new Error('Vivari preview Service Worker did not contain the expected injectWsShim tag anchor.');
const diagnosticVariable = `  ${marker}\n  const diagnosticTag = html.includes('data-browser-runtime-diagnostics-v1') ? '' : ${JSON.stringify(bootstrap)};\n  const tag =\n    flag +\n    diagnosticTag +\n`;
const patched = source.replace(anchor, diagnosticVariable);
if (patched === source) throw new Error('Vivari diagnostic injection made no changes.');
fs.writeFileSync(file, patched);
console.log(`Patched Vivari preview diagnostics: ${file}`);
