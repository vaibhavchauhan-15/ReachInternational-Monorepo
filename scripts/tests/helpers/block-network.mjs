/**
 * Network kill-switch preloaded via `node --import` during offline guard tests.
 * Guarantees subprocess tests can NEVER make DNS, TCP, TLS, HTTP, or fetch calls
 * even while testing unguarded scripts in the red phase.
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

function abortNetwork(kind, target) {
  throw new Error(`NETWORK_BLOCKED_IN_TEST (${kind}): ${String(target || '')}`);
}

globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  abortNetwork('fetch', url);
};

http.request = (...args) => abortNetwork('http.request', args[0]?.href || args[0]?.hostname || args[0]);
http.get = (...args) => abortNetwork('http.get', args[0]?.href || args[0]?.hostname || args[0]);
https.request = (...args) => abortNetwork('https.request', args[0]?.href || args[0]?.hostname || args[0]);
https.get = (...args) => abortNetwork('https.get', args[0]?.href || args[0]?.hostname || args[0]);

net.Socket.prototype.connect = function blockedSocketConnect(options) {
  const host = typeof options === 'object' && options !== null ? options.host || options.path : options;
  abortNetwork('net.connect', host);
};
