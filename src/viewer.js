'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const client = require('./client');
const registry = require('./registry');
const sc = require('./crypto');

const UI_FILE = path.join(__dirname, 'viewer-ui.html');

function injectBase(html, domain) {
  const base = '<base href="/@/' + domain + '/">';
  if (/<base\s/i.test(html)) return html;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + base);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => m + '<head>' + base + '</head>');
  return base + html;
}

function cookieOf(req, key) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === key) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

function startViewer({ port = 7677, host = '127.0.0.1', token = null, log = null } = {}) {
  const sessionToken = token || sc.randomToken(18);
  const uiTemplate = fs.readFileSync(UI_FILE, 'utf8');

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const authorized = cookieOf(req, 'shitp_token') === sessionToken || url.searchParams.get('t') === sessionToken;

    if (!authorized) {
      return send(res, 401, { 'content-type': 'text/plain; charset=utf-8' },
        'SHITP Studio viewer is loopback-only and token-locked.\nOpen it with: shitp open shitp://localhost:4437\n');
    }

    const setToken = cookieOf(req, 'shitp_token')
      ? null
      : 'shitp_token=' + sessionToken + '; Path=/; HttpOnly; SameSite=Lax';

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = uiTemplate.replace('__SHITP_TOKEN__', sessionToken).replace('__SHITP_HOME__', registry.HOME);
      const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
      if (setToken) headers['set-cookie'] = setToken;
      return send(res, 200, headers, html);
    }

    if (url.pathname === '/api/status') {
      const config = registry.loadConfig();
      return send(res, 200, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify({
        version: '1.0',
        home: registry.HOME,
        peers: registry.loadPeers(),
        domains: registry.listDomains().map((d) => ({ name: d.name, fingerprint: d.fingerprint, host: d.host, root: d.root })),
        viewer: { host, port },
        config
      }));
    }

    if (url.pathname === '/api/probe') {
      const name = url.searchParams.get('name') || '';
      let payload;
      try {
        const result = await client.probe(name);
        payload = result;
      } catch (err) {
        payload = { error: err.message };
      }
      return send(res, 200, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify(payload));
    }

    let target = null;
    if (url.pathname.startsWith('/@/')) {
      const rest = url.pathname.slice(3);
      const slash = rest.indexOf('/');
      const domain = slash === -1 ? rest : rest.slice(0, slash);
      const sub = slash === -1 ? '/' : rest.slice(slash);
      target = 'shitp://' + domain + sub;
    } else if (url.searchParams.get('url')) {
      target = url.searchParams.get('url');
    } else if (cookieOf(req, 'shitp_domain')) {
      target = 'shitp://' + cookieOf(req, 'shitp_domain') + url.pathname;
    }

    if (!target) {
      return send(res, 404, { 'content-type': 'text/plain; charset=utf-8' }, 'no target');
    }

    const parsed = client.parseShitpUrl(target.includes('?') ? target : target + url.search);
    const domainKey = parsed.host;
    let response;
    try {
      const trust = registry.loadTrust();
      response = await client.fetchUrl(parsed.href, { expectFingerprint: trust[domainKey] || null });
    } catch (err) {
      const message = String(err.message).replace(/[&<>]/g, '');
      const html = '<!DOCTYPE html><meta charset="utf-8"><body style="background:#0b0d0c;color:#c8d6c9;font:14px/1.8 ui-monospace,monospace;padding:9vh 6vw">' +
        '<h1 style="color:#f08a7e;letter-spacing:.18em;font-size:18px">SHITP EDGE UNREACHABLE</h1>' +
        '<p>' + message + '</p>' +
        '<p style="color:#4d5a4f">' + parsed.href + '</p></body>';
      return send(res, 502, { 'content-type': 'text/html; charset=utf-8' }, html);
    }

    const type = response.headers['content-type'] || 'application/octet-stream';
    const cookies = [];
    if (setToken) cookies.push(setToken);
    cookies.push('shitp_domain=' + encodeURIComponent(domainKey) + '; Path=/; HttpOnly; SameSite=Lax');

    let body = response.body;
    const headers = {
      'content-type': type,
      'cache-control': 'no-store',
      'set-cookie': cookies
    };
    if (type.includes('text/html')) body = Buffer.from(injectBase(body.toString('utf8'), domainKey), 'utf8');
    headers['content-length'] = String(body.length);
    if (log) log('proxy ' + parsed.href + ' -> ' + response.status);
    return send(res, response.status, headers, body);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const info = {
        server,
        token: sessionToken,
        port: server.address().port,
        host,
        urlFor: (rawUrl) => 'http://127.0.0.1:' + server.address().port + '/?t=' + sessionToken + (rawUrl ? '&url=' + encodeURIComponent(rawUrl) : ''),
        close: () => new Promise((done) => server.close(done))
      };
      resolve(info);
    });
  });
}

function openBrowser(url) {
  const { spawn } = require('child_process');
  const platform = process.platform;
  const args = platform === 'darwin' ? ['open', url] : platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url];
  try {
    const child = spawn(args[0], args.slice(1), { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  } catch (err) {
    return false;
  }
}

module.exports = { startViewer, openBrowser };
