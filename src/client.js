'use strict';

const net = require('net');
const dns = require('dns');
const { clientHandshake, VERSION } = require('./transport');
const registry = require('./registry');

const DEFAULT_PORT = registry.DEFAULT_PORT;

function parseShitpUrl(input) {
  let raw = String(input || '').trim();
  if (!/^shitp:\/\//i.test(raw)) raw = 'shitp://' + raw;
  const body = raw.replace(/^shitp:\/\//i, '');
  const slash = body.indexOf('/');
  const authority = slash === -1 ? body : body.slice(0, slash);
  let rest = slash === -1 ? '/' : body.slice(slash);
  if (!authority) throw new Error('SHITP URL has no host');

  let namePart = authority;
  let endpointPart = '';
  const at = authority.lastIndexOf('@');
  if (at > -1) {
    namePart = authority.slice(0, at);
    endpointPart = authority.slice(at + 1);
  }

  let port = DEFAULT_PORT;
  const stripPort = (value) => {
    const idx = value.lastIndexOf(':');
    if (idx === -1) return value;
    port = Number(value.slice(idx + 1)) || DEFAULT_PORT;
    return value.slice(0, idx);
  };

  let name = namePart;
  let endpoint = null;
  if (endpointPart) {
    const ipOnly = stripPort(endpointPart);
    endpoint = { host: ipOnly, port, source: 'override' };
  } else {
    name = stripPort(namePart);
  }

  name = name.toLowerCase().replace(/\.$/, '');
  let local = false;
  if (!name || name === 'localhost') {
    local = true;
    name = 'localhost';
    if (!endpoint) endpoint = { host: '127.0.0.1', port, source: 'loopback' };
  } else if (net.isIP(name)) {
    local = name === '127.0.0.1' || name === '::1';
    if (!endpoint) endpoint = { host: name, port, source: 'literal' };
    if (local) name = 'localhost';
  } else if (!/\.web$/.test(name)) {
    name = name + '.web';
  }
  if (!rest.startsWith('/')) rest = '/' + rest;
  const href = 'shitp://' + name + (endpoint ? '@' + endpoint.host + ':' + endpoint.port : port !== DEFAULT_PORT ? ':' + port : '') + rest;
  return { host: name, port, path: rest, local, endpoint, href };
}

function splitEndpoint(endpoint) {
  const idx = endpoint.lastIndexOf(':');
  if (idx === -1) return { host: endpoint, port: DEFAULT_PORT };
  return { host: endpoint.slice(0, idx), port: Number(endpoint.slice(idx + 1)) || DEFAULT_PORT };
}

async function resolveEndpoint(host, port, local, override) {
  if (override) return override;
  if (local) return { host: host === 'localhost' ? '127.0.0.1' : host, port, source: 'loopback' };
  if (net.isIP(host)) return { host, port, source: 'literal' };
  const hosts = registry.loadHosts();
  if (hosts[host]) {
    const parsed = splitEndpoint(hosts[host]);
    return { host: parsed.host, port: parsed.port || port, source: 'hosts' };
  }
  const resolver = process.env.SHITP_RESOLVER;
  if (resolver) {
    try {
      const response = await fetch(resolver.replace(/\/$/, '') + '/' + encodeURIComponent(host));
      if (response.ok) {
        const data = await response.json();
        if (data && data.host) return { host: data.host, port: data.port || port, source: 's-dns' };
      }
    } catch (err) {
      void err;
    }
  }
  return { host, port, source: 'dns' };
}

function connect(endpoint, timeout) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: endpoint.host, port: endpoint.port });
    const fail = (err) => {
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeout, () => fail(new Error('connect timeout to ' + endpoint.host + ':' + endpoint.port)));
    socket.once('error', fail);
    socket.once('connect', () => {
      socket.setTimeout(0);
      socket.removeListener('error', fail);
      resolve(socket);
    });
  });
}

async function openSession(url, { timeout = 8000, expectFingerprint } = {}) {
  const target = parseShitpUrl(url);
  const endpoint = await resolveEndpoint(target.host, target.port, target.local, target.endpoint);
  const socket = await connect(endpoint, timeout);
  const session = await clientHandshake(socket, {
    hostname: target.local ? 'localhost' : target.host,
    expectFingerprint,
    local: target.local
  });
  if (session.ready.status !== 'ok') {
    session.framed.close();
    const err = new Error('domain not served here');
    err.code = 'UNKNOWN_DOMAIN';
    err.ready = session.ready;
    throw err;
  }
  return { target, endpoint, session };
}

async function fetchUrl(url, options = {}) {
  const { target, endpoint, session } = await openSession(url, options);
  try {
    await session.channel.send({
      m: 'GET',
      p: target.path,
      h: { host: target.host, 'user-agent': 'SHITP-Studio/1.0' }
    });
    const response = await session.channel.receive();
    const body = Buffer.from(response.b || '', 'base64');
    return {
      url: target.href,
      status: response.s || 200,
      headers: response.h || {},
      body,
      endpoint,
      fingerprint: session.fingerprint,
      mismatch: session.fingerprintMismatch,
      server: session.ready
    };
  } finally {
    session.framed.close();
  }
}

async function probe(rawName, { timeout = 1200 } = {}) {
  const name = registry.normalizeName(rawName);
  const reg = registry.loadRegistry();
  if (reg.domains[name]) {
    return { name, state: 'local', source: 'local-registry', detail: 'already present in the local registry' };
  }
  const peers = registry.loadPeers();
  const results = [];
  for (const peer of peers) {
    const endpoint = splitEndpoint(peer);
    let socket;
    try {
      socket = await connect(endpoint, timeout);
      const session = await clientHandshake(socket, { hostname: name, expectFingerprint: null, local: false, timeout });
      const status = session.ready.status;
      session.framed.close();
      if (status === 'ok') {
        return {
          name,
          state: 'taken',
          source: peer,
          detail: 'edge ' + peer + ' answered for this domain, fingerprint ' + (session.ready.fingerprint || session.fingerprint)
        };
      }
      results.push({ peer, reachable: true, servesDomain: false });
    } catch (err) {
      if (socket) socket.destroy();
      results.push({ peer, reachable: false, error: err.message });
    }
  }
  return { name, state: 'free', source: 'network-scan', detail: 'no answer from any of the ' + peers.length + ' known edges', peers: results };
}

module.exports = {
  parseShitpUrl,
  resolveEndpoint,
  openSession,
  fetchUrl,
  probe,
  DEFAULT_PORT,
  VERSION
};
