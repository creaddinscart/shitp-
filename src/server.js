'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { serverHandshake, VERSION } = require('./transport');
const sc = require('./crypto');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf'
};

function isLoopback(address) {
  if (!address) return false;
  return address === '::1' || address === '127.0.0.1' || address.startsWith('::ffff:127.') || address.startsWith('127.');
}

function notFoundBody(hostname, pathname) {
  return Buffer.from(
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>404 - SHITP</title>' +
      '<style>body{background:#0b0d0c;color:#c8d6c9;font:14px/1.7 ui-monospace,Menlo,monospace;padding:8vh 6vw}' +
      'h1{font-size:20px;letter-spacing:.22em;color:#7ef0a8}.k{color:#4d5a4f}code{color:#e8c07d}</style></head>' +
      '<body><h1>404 / NO SUCH PAGE</h1>' +
      '<p class="k">host</p><p><code>' +
      escapeHtml(hostname) +
      '</code></p><p class="k">path</p><p><code>' +
      escapeHtml(pathname) +
      '</code></p>' +
      '<p class="k">The SHITP edge answered. This path simply is not part of the site.</p>' +
      '</body></html>'
  );
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function resolvePath(root, pathname) {
  const absRoot = path.resolve(root);
  const decoded = decodeURIComponent(pathname.split('?')[0]);
  const normalized = path.posix.normalize('/' + decoded);
  if (normalized.includes('..')) return null;
  let target = path.join(absRoot, normalized);
  if (!target.startsWith(absRoot)) return null;
  const stat = fs.existsSync(target) ? fs.statSync(target) : null;
  if (stat && stat.isDirectory()) target = path.join(target, 'index.html');
  if (!fs.existsSync(target)) {
    const fallback = path.join(absRoot, normalized + '.html');
    if (fs.existsSync(fallback)) return fallback;
    return null;
  }
  return target;
}

function createRequestHandler({ domain, root, identity, local, log }) {
  return async function handle(request) {
    const method = String(request.m || 'GET').toUpperCase();
    const target = String(request.p || '/');
    const pathname = target.split('?')[0] || '/';
    if (log) log(method + ' ' + pathname);

    if (pathname === '/.well-known/shitp.json' || pathname === '/.shitp/identity') {
      const body = Buffer.from(JSON.stringify({
        protocol: 'shitp',
        version: VERSION,
        domain: local ? 'localhost' : domain,
        fingerprint: local ? null : identity.fingerprint,
        local: Boolean(local),
        keyBits: 1024
      }, null, 2));
      return { s: 200, h: { 'content-type': 'application/json; charset=utf-8' }, b: body.toString('base64') };
    }

    if (method === 'OPTIONS') {
      return { s: 204, h: {}, b: '' };
    }

    if (!root) {
      const body = Buffer.from('<!DOCTYPE html><meta charset="utf-8"><title>SHITP edge</title>' +
        '<style>body{background:#0b0d0c;color:#c8d6c9;font:14px/1.8 ui-monospace,monospace;padding:9vh 6vw}h1{color:#7ef0a8;letter-spacing:.2em}</style>' +
        '<h1>' + escapeHtml(local ? 'SHITP LOCAL EDGE' : escapeHtml(domain)) + '</h1>' +
        '<p>Transport is up. No document root is attached to this edge yet.</p>' +
        '<p>Attach one with <code>shitp serve ' + escapeHtml(local ? '--local' : domain) + ' --root ./site</code></p>');
      return { s: 200, h: { 'content-type': 'text/html; charset=utf-8' }, b: body.toString('base64') };
    }

    const file = resolvePath(root, pathname);
    if (!file) {
      return { s: 404, h: { 'content-type': 'text/html; charset=utf-8' }, b: notFoundBody(domain, pathname).toString('base64') };
    }
    const body = fs.readFileSync(file);
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    return { s: 200, h: { 'content-type': type, 'content-length': String(body.length) }, b: body.toString('base64') };
  };
}

function startServer({
  identity,
  domain,
  root = null,
  port = 4437,
  host = '0.0.0.0',
  local = false,
  log = null,
  onReady = null
}) {
  const handle = createRequestHandler({ domain, root, identity, local, log });
  const server = net.createServer();
  const stats = { connections: 0, requests: 0, started: new Date().toISOString() };

  server.on('connection', async (socket) => {
    socket.setNoDelay(true);
    const peer = socket.remoteAddress;
    if (local && !isLoopback(peer)) {
      socket.destroy();
      return;
    }
    stats.connections += 1;
    let session;
    try {
      session = await serverHandshake(socket, { identity, domain, local });
    } catch (err) {
      socket.destroy();
      return;
    }
    if (!session.matched) {
      session.framed.close();
      return;
    }
    session.framed.socket.setTimeout(0);
    while (true) {
      let request;
      try {
        request = await session.channel.receive();
      } catch (err) {
        break;
      }
      stats.requests += 1;
      let response;
      try {
        response = await handle(request);
      } catch (err) {
        response = { s: 500, h: { 'content-type': 'text/plain; charset=utf-8' }, b: Buffer.from('shitp internal error').toString('base64') };
      }
      try {
        await session.channel.send(response);
      } catch (err) {
        break;
      }
    }
    session.framed.close();
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const info = {
        server,
        stats,
        port: server.address().port,
        host,
        domain: local ? 'localhost' : domain,
        fingerprint: local ? null : identity.fingerprint,
        close: () => new Promise((done) => server.close(done))
      };
      if (onReady) onReady(info);
      resolve(info);
    });
  });
}

function identityFromKey(encoded) {
  const seed = sc.decodeDomainKey(encoded);
  return sc.deriveIdentity(seed);
}

module.exports = {
  startServer,
  identityFromKey,
  isLoopback,
  MIME
};
