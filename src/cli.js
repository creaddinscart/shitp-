'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const crypto = require('crypto');
const http = require('http');

const sc = require('./crypto');
const registry = require('./registry');
const client = require('./client');
const { startServer, identityFromKey, isLoopback } = require('./server');
const { startViewer, openBrowser } = require('./viewer');

const P = {
  green: (s) => '\x1b[38;5;114m' + s + '\x1b[0m',
  dim: (s) => '\x1b[38;5;242m' + s + '\x1b[0m',
  amber: (s) => '\x1b[38;5;180m' + s + '\x1b[0m',
  red: (s) => '\x1b[38;5;210m' + s + '\x1b[0m',
  bold: (s) => '\x1b[1m' + s + '\x1b[0m'
};

const ZH = (process.env.SHITP_LANG || 'en').toLowerCase().startsWith('zh');
const msg = (en, zh) => (ZH ? zh : en);

const TAKEN = msg('Sorry, this domain appears to be already registered.', '抱歉，这个域名貌似已被注册。');
const FREE = msg('Yes - register it before somebody else does.', '是的，趁别人没注册前开始注册吧！');

function flag(args, name, fallback) {
  const idx = args.indexOf('--' + name);
  if (idx === -1) return fallback;
  const value = args[idx + 1];
  return value && !value.startsWith('--') ? value : true;
}

function positional(args) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i].startsWith('--')) {
      if (args[i + 1] && !args[i + 1].startsWith('--')) i += 1;
      continue;
    }
    out.push(args[i]);
  }
  return out;
}

function banner() {
  console.log('');
  console.log(P.green('  SHITP STUDIO 1.0') + P.dim('  ·  global-encryption transport for .web'));
  console.log(P.dim('  authority shit.pub  ·  licence SHITP-NL-1.0  ·  key 1024-bit'));
  console.log('');
}

function help() {
  banner();
  console.log(P.bold('  DOMAINS'));
  console.log('    shitp check <name.web>            probe the network: taken or free');
  console.log('    shitp register <name.web>         mint a domain and a 1024-bit domain key');
  console.log('    shitp list                        domains held on this machine');
  console.log('    shitp key <name.web>              print the key, to paste elsewhere');
  console.log('    shitp bind <name.web>             paste a key here, bind this machine');
  console.log('    shitp drop <name.web>             remove from the local registry');
  console.log('');
  console.log(P.bold('  PUBLISHING'));
  console.log('    shitp serve <name.web> --root .   run an edge for that domain');
  console.log('    shitp serve --local --port 4437   loopback-only edge, for development');
  console.log('');
  console.log(P.bold('  READING'));
  console.log('    shitp open shitp://localhost:4437 start the viewer and render the page');
  console.log('    shitp fetch shitp://name.web/     fetch and decode a page into the terminal');
  console.log('');
  console.log(P.bold('  TOOLS'));
  console.log('    shitp peers [add <ip:port>]       list or add edges used for probing');
  console.log('    shitp doctor                      self-check: node, ciphers, keystore, peers');
  console.log('');
  console.log(P.dim('  SHITP_LANG=zh restores the Chinese wording of the availability answers'));
  console.log('');
}

function domainArg(raw) {
  let value = String(raw || '').trim().replace(/^shitp:\/\//i, '');
  value = value.split('/')[0];
  value = value.split('@')[0];
  if (!/^localhost$/i.test(value) && !/\.web$/i.test(value)) value += '.web';
  return registry.normalizeName(value);
}

async function cmdCheck(name) {
  const target = domainArg(name);
  process.stdout.write(P.dim('probing ' + registry.loadPeers().join(', ') + ' ...\n'));
  const result = await client.probe(target);
  if (result.state === 'free') {
    console.log(P.green(FREE));
    console.log(P.dim('  ' + result.detail));
    console.log(P.dim('  next: shitp register ' + target));
  } else {
    console.log(P.red(TAKEN));
    console.log(P.dim('  ' + result.detail));
  }
  return result;
}

function starterPage(domain) {
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>shitp://' + domain + '</title>\n<style>\n' +
    '  body { margin: 0; background: #000; color: #f2f2f2; font: 15px/1.65 "Helvetica Neue", Helvetica, Arial, sans-serif; }\n' +
    '  .in { max-width: 640px; margin: 0 auto; padding: 12vh 24px; }\n' +
    '  h1 { font-family: "Linux Libertine", Georgia, serif; font-size: 30px; font-weight: 400;\n' +
    '       border-bottom: 1px solid #3a3a3a; padding-bottom: 5px; margin: 0 0 12px; }\n' +
    '  p { color: #cfcfcf; margin: 10px 0; }\n' +
    '  code { font-family: ui-monospace, Menlo, monospace; font-size: 13px; color: #9b9b9b; }\n' +
    '</style>\n</head>\n<body>\n<div class="in">\n' +
    '<h1>shitp://' + domain + '</h1>\n' +
    '<p>This document is served by the machine that owns the domain. Replace ' +
    '<code>index.html</code> in this directory with your own page.</p>\n' +
    '<p>Edit here, reload there. No deploy step, no build step, no hosting provider.</p>\n' +
    '</div>\n</body>\n</html>\n';
}

async function cmdRegister(name, args) {
  const target = domainArg(name);
  const probe = await client.probe(target);
  if (probe.state !== 'free') {
    console.log(P.red(TAKEN));
    console.log(P.dim('  ' + probe.detail));
    process.exitCode = 1;
    return;
  }
  console.log(P.green(FREE));
  const { seed, encoded } = sc.generateDomainKey();
  const identity = sc.deriveIdentity(seed);
  const rootArg = flag(args, 'root', null);
  const root = rootArg ? path.resolve(String(rootArg)) : path.resolve('site');
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
    console.log(P.dim('  created document root ' + root));
  }
  const indexPath = path.join(root, 'index.html');
  if (!fs.existsSync(indexPath)) {
    fs.writeFileSync(indexPath, starterPage(target), 'utf8');
    console.log(P.dim('  wrote a starter page at ' + indexPath));
  }
  let host = flag(args, 'host', null);
  if (!host) {
    const used = new Set(registry.listDomains().map((d) => {
      const parts = String(d.host || '').split(':');
      return parts[parts.length - 1];
    }));
    let port = registry.DEFAULT_PORT;
    while (used.has(String(port))) port += 1;
    host = '127.0.0.1:' + port;
    if (port !== registry.DEFAULT_PORT) console.log(P.dim('  port ' + registry.DEFAULT_PORT + ' is taken by another domain, assigned ' + port));
  }
  registry.registerDomain(target, { title: flag(args, 'title', '') || '' });
  registry.commitDomain(target, {
    key: encoded,
    fingerprint: identity.fingerprint,
    root,
    host: String(host),
    title: flag(args, 'title', '') || ''
  });
  console.log('');
  console.log('  ' + P.bold('domain') + '       shitp://' + target);
  console.log('  ' + P.bold('fingerprint') + '  ' + identity.fingerprint);
  console.log('  ' + P.bold('key') + '          1024-bit. this string is the domain itself.');
  console.log('');
  console.log(P.dim('  ' + encoded));
  console.log('');
  console.log(P.dim('  next steps'));
  console.log(P.dim('    1. shitp serve ' + target + ' --root ' + root));
  console.log(P.dim('    2. on a public server, paste the key above with: shitp bind ' + target));
  console.log(P.dim('    3. keep a copy of the key somewhere that is not that server'));
  console.log('');
}

function cmdList() {
  const domains = registry.listDomains();
  if (!domains.length) {
    console.log(P.dim('  no .web domain on this machine yet. try: shitp register myname.web'));
    return;
  }
  console.log('');
  for (const d of domains) {
    console.log('  ' + P.green(d.name.padEnd(26)) + P.dim((d.host || 'unbound').padEnd(22) + (d.root || '')));
    console.log('  ' + ' '.repeat(26) + P.dim(d.fingerprint || 'no key'));
  }
  console.log('');
}

function cmdKey(name) {
  const target = domainArg(name);
  const reg = registry.loadRegistry();
  const entry = reg.domains[target];
  if (!entry || !entry.key) {
    console.log(P.red('  no key for that domain on this machine'));
    process.exitCode = 1;
    return;
  }
  console.log(entry.key);
}

function readSecret(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function cmdBind(name, args) {
  const target = domainArg(name);
  let key = args.find((a) => a.startsWith('SHITP1-')) || flag(args, 'key', null);
  if (!key) {
    console.log(P.dim('  paste the 1024-bit domain key generated on your own machine, then press enter:'));
    key = await readSecret('  key> ');
  }
  if (!key || !String(key).startsWith(sc.KEY_PREFIX)) {
    console.log(P.red('  not a domain key: it has to start with SHITP1-'));
    process.exitCode = 1;
    return;
  }
  const seed = sc.decodeDomainKey(String(key).replace(/\s+/g, ''));
  const identity = sc.deriveIdentity(seed);
  const reg = registry.loadRegistry();
  if (!reg.domains[target]) registry.registerDomain(target, {});
  const rootArg = flag(args, 'root', null);
  const host = flag(args, 'host', null);
  registry.commitDomain(target, {
    key: String(key).replace(/\s+/g, ''),
    fingerprint: identity.fingerprint,
    root: rootArg ? path.resolve(String(rootArg)) : null,
    host: host ? String(host) : null
  });
  console.log(P.green('  bound. this machine now holds the private key for ' + target));
  console.log(P.dim('  fingerprint ' + identity.fingerprint));
  console.log(P.dim('  compare it with the one printed on the machine that registered the domain'));
  console.log(P.dim('  next: shitp serve ' + target + ' --root ./site --port ' + registry.DEFAULT_PORT));
}

function cmdDrop(name) {
  const target = domainArg(name);
  registry.removeDomain(target);
  console.log(P.dim('  removed ' + target + ' from the local registry'));
}

async function cmdServe(args) {
  const local = args.includes('--local');
  const port = Number(flag(args, 'port', registry.DEFAULT_PORT));
  const host = String(flag(args, 'host', '0.0.0.0'));
  const rootArg = flag(args, 'root', null);
  const name = positional(args).find((a) => a.endsWith('.web'));

  if (local) {
    const root = rootArg ? path.resolve(String(rootArg)) : path.resolve('.');
    if (!fs.existsSync(root)) {
      throw new Error('document root not found: ' + root +
        '\n  create it and add an index.html, then run the command again.');
    }
    const info = await startServer({
      identity: null,
      domain: 'localhost',
      root,
      port,
      host: '127.0.0.1',
      local: true,
      log: (line) => console.log(P.dim('  ' + line))
    });
    banner();
    console.log('  ' + P.green('LOCAL EDGE UP') + P.dim('  shitp://localhost:' + info.port));
    console.log(P.dim('  document root ' + root));
    console.log(P.dim('  loopback only: a non-local peer is dropped before the handshake'));
    console.log('');
    console.log(P.dim('  read it with:  shitp open shitp://localhost:' + info.port));
    console.log('');
    return info;
  }

  if (!name) throw new Error('usage: shitp serve <name.web> --root ./site   or   shitp serve --local --port 4437');
  const target = domainArg(name);
  const reg = registry.loadRegistry();
  const entry = reg.domains[target];
  if (!entry || !entry.key) {
    console.log(P.red('  no key for ' + target + ' on this machine. run register or bind first.'));
    process.exitCode = 1;
    return;
  }
  const identity = identityFromKey(entry.key);
  const root = rootArg ? path.resolve(String(rootArg)) : entry.root;
  if (root && !fs.existsSync(root)) {
    throw new Error('document root not found: ' + root +
      '\n  the registry points at a directory that no longer exists.' +
      '\n  create it, or re-register with: shitp register ' + entry.name + ' --root <dir>');
  }
  const info = await startServer({
    identity,
    domain: target,
    root,
    port,
    host,
    local: false,
    log: (line) => console.log(P.dim('  ' + line))
  });
  banner();
  console.log('  ' + P.green('EDGE UP') + '  shitp://' + target + P.dim('  on ' + host + ':' + info.port));
  console.log(P.dim('  fingerprint ' + info.fingerprint));
  console.log(P.dim('  document root ' + (root || '(none)')));
  console.log('');
  console.log(P.dim('  going public: open TCP ' + info.port + ' in the OS firewall and in the provider console,'));
  console.log(P.dim('  then point your clients at this address (docs/DEPLOY.md)'));
  console.log('');
  return info;
}

function viewerAlive(port, token) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/status?t=' + encodeURIComponent(token), timeout: 700 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function cmdOpen(args) {
  const target = positional(args)[0] || 'localhost:' + registry.DEFAULT_PORT;
  const url = target.startsWith('shitp://') ? target : 'shitp://' + target;
  const wanted = Number(flag(args, 'port', 7677));

  const running = registry.loadViewer();
  if (running && running.port && running.token && await viewerAlive(running.port, running.token)) {
    const reuseUrl = 'http://127.0.0.1:' + running.port + '/?t=' + running.token + '&url=' + encodeURIComponent(url);
    banner();
    console.log('  ' + P.green('VIEWER ALREADY UP') + P.dim('  http://127.0.0.1:' + running.port));
    console.log(P.dim('  target   ' + url));
    console.log(P.dim('  reusing the viewer started earlier in this session'));
    console.log('');
    console.log('  ' + reuseUrl);
    console.log('');
    if (!args.includes('--no-open')) openBrowser(reuseUrl);
    return { port: running.port, token: running.token, urlFor: () => reuseUrl, close: async () => {} };
  }

  let viewer = null;
  let port = wanted;
  let note = null;
  for (let attempt = 0; attempt < 12 && !viewer; attempt += 1) {
    try {
      viewer = await startViewer({ port, log: (line) => console.log(P.dim('  ' + line)) });
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
      if (attempt === 0) note = port + ' is busy';
      port += 1;
    }
  }
  if (!viewer) {
    console.log(P.red('  no free port between ' + wanted + ' and ' + (wanted + 11)));
    process.exitCode = 1;
    return;
  }
  registry.saveViewer({ port: viewer.port, token: viewer.token, pid: process.pid, since: new Date().toISOString() });
  const browserUrl = viewer.urlFor(url);
  banner();
  console.log('  ' + P.green('VIEWER UP') + P.dim('  http://127.0.0.1:' + viewer.port));
  if (note) console.log(P.dim('  note     ' + note + ', moved to ' + viewer.port));
  console.log(P.dim('  target   ' + url));
  console.log(P.dim('  token    ' + viewer.token.slice(0, 8) + '...   loopback only, token locked'));
  console.log('');
  console.log('  ' + browserUrl);
  console.log('');
  if (!args.includes('--no-open')) openBrowser(browserUrl);
  return viewer;
}

async function cmdFetch(args) {
  const target = positional(args)[0];
  if (!target) throw new Error('usage: shitp fetch shitp://name.web/');
  const url = target.startsWith('shitp://') ? target : 'shitp://' + target;
  const response = await client.fetchUrl(url);
  console.log(P.dim('  ' + response.status + '  ' + response.headers['content-type'] + '  via ' + response.endpoint.host + ':' + response.endpoint.port));
  console.log(P.dim('  ' + response.fingerprint + (response.mismatch ? '  [FINGERPRINT MISMATCH]' : '')));
  console.log('');
  console.log(response.body.toString('utf8'));
}

function cmdPeers(args) {
  if (positional(args)[0] === 'add') {
    const endpoint = positional(args)[1];
    if (!endpoint) throw new Error('usage: shitp peers add 1.2.3.4:4437');
    registry.addPeer(endpoint);
    console.log(P.green('  peer added ' + endpoint));
    return;
  }
  for (const peer of registry.loadPeers()) console.log('  ' + peer);
}

async function cmdDoctor() {
  banner();
  const checks = [];
  registry.ensureHome();
  checks.push(['node', process.version, true]);
  checks.push(['shitp home', registry.HOME, fs.existsSync(registry.HOME)]);
  const cipherOk = crypto.getCiphers().includes('chacha20-poly1305');
  checks.push(['chacha20-poly1305', cipherOk ? 'available' : 'missing', cipherOk]);
  let x25519Ok = true;
  try {
    crypto.generateKeyPairSync('x25519');
  } catch (err) {
    x25519Ok = false;
  }
  checks.push(['x25519 / ed25519', x25519Ok ? 'available' : 'missing', x25519Ok]);
  const probePath = path.join(registry.HOME, 'probe.tmp');
  let writable = true;
  try {
    registry.ensureHome();
    fs.writeFileSync(probePath, 'ok', { mode: 0o600 });
    fs.unlinkSync(probePath);
  } catch (err) {
    writable = false;
  }
  checks.push(['registry writable', writable ? 'yes' : 'no', writable]);
  for (const [label, value, ok] of checks) {
    console.log('  ' + (ok ? P.green('PASS') : P.red('FAIL')) + '  ' + label.padEnd(22) + P.dim(String(value)));
  }
  console.log('');
  console.log(P.dim('  peers   ' + registry.loadPeers().join(', ')));
  console.log(P.dim('  domains ' + registry.listDomains().length));
  console.log('');
}

async function main(argv) {
  const args = argv.slice(2);
  const command = args[0];
  const rest = args.slice(1);
  try {
    switch (command) {
      case undefined:
      case 'help':
      case '--help':
        help();
        return;
      case 'check':
      case 'available':
        await cmdCheck(rest[0]);
        return;
      case 'register':
        await cmdRegister(rest[0], rest);
        return;
      case 'list':
        cmdList();
        return;
      case 'key':
        cmdKey(rest[0]);
        return;
      case 'bind':
        await cmdBind(rest[0], rest);
        return;
      case 'drop':
        cmdDrop(rest[0]);
        return;
      case 'serve':
        await cmdServe(rest);
        return;
      case 'open':
        await cmdOpen(rest);
        return;
      case 'fetch':
        await cmdFetch(rest);
        return;
      case 'peers':
        cmdPeers(rest);
        return;
      case 'doctor':
        await cmdDoctor();
        return;
      default:
        console.log(P.red('  unknown command: ' + command));
        help();
        process.exitCode = 1;
    }
  } catch (err) {
    console.log(P.red('  error: ' + err.message));
    process.exitCode = 1;
  }
}

module.exports = { main, TAKEN, FREE, isLoopback };
