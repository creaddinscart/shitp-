'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = process.env.SHITP_HOME || path.join(os.homedir(), '.shitp');
const FILES = {
  registry: path.join(HOME, 'registry.json'),
  hosts: path.join(HOME, 'hosts.json'),
  trust: path.join(HOME, 'trust.json'),
  peers: path.join(HOME, 'peers.json'),
  config: path.join(HOME, 'config.json'),
  viewer: path.join(HOME, 'viewer.json')
};

const TLD = 'web';
const DEFAULT_PORT = 4437;

const RESERVED = new Set([
  'localhost',
  'local',
  'broadcasthost',
  'all-nodes',
  'all-routers',
  'ip6-localhost',
  'ip6-loopback'
]);

function ensureHome() {
  if (!fs.existsSync(HOME)) fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  return HOME;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureHome();
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

function loadRegistry() {
  const reg = readJson(FILES.registry, null);
  if (!reg || typeof reg !== 'object' || !reg.domains) return { version: '1.0', domains: {} };
  return reg;
}

function saveRegistry(reg) {
  writeJson(FILES.registry, reg);
}

function loadHosts() {
  return readJson(FILES.hosts, {});
}

function saveHosts(hosts) {
  writeJson(FILES.hosts, hosts);
}

function loadTrust() {
  return readJson(FILES.trust, {});
}

function saveTrust(trust) {
  writeJson(FILES.trust, trust);
}

function loadPeers() {
  const stored = readJson(FILES.peers, []);
  const env = (process.env.SHITP_PEERS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const merged = [];
  for (const entry of [].concat(stored, env, '127.0.0.1:' + DEFAULT_PORT)) {
    if (entry && !merged.includes(entry)) merged.push(entry);
  }
  return merged;
}

function loadViewer() {
  return readJson(FILES.viewer, null);
}

function saveViewer(state) {
  ensureHome();
  writeJson(FILES.viewer, state);
  return state;
}

function clearViewer() {
  try { fs.unlinkSync(FILES.viewer); } catch (err) { /* already gone */ }
}

function loadConfig() {
  return readJson(FILES.config, { v: '1.0', autobind: true, viewerPort: 7677 });
}

function saveConfig(config) {
  writeJson(FILES.config, config);
}

function normalizeName(input) {
  let raw = String(input || '').trim().toLowerCase();
  raw = raw.replace(/^shitp:\/\//, '');
  raw = raw.replace(/[:/].*$/, '');
  raw = raw.replace(/\.$/, '');
  if (!raw) throw new Error('a domain cannot be empty');
  if (raw === 'localhost' || RESERVED.has(raw)) {
    throw new Error('localhost and the reserved hostnames live in the local namespace and can never be registered as .web');
  }
  const labels = raw.split('.');
  const last = labels[labels.length - 1];
  if (labels.length < 2 || last !== TLD) {
    throw new Error('SHITP 1.0 offers the .web suffix only, for example myname.web');
  }
  for (const label of labels) {
    if (!label.length || label.length > 63) throw new Error('each label must be 1-63 characters');
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)) {
      throw new Error('labels allow lowercase letters, digits and hyphens, and may not start or end with a hyphen');
    }
  }
  if (RESERVED.has(labels[0]) || labels[0] === 'www-localhost') {
    throw new Error('that label is reserved and cannot be registered');
  }
  return raw;
}

function domainState(name) {
  const reg = loadRegistry();
  const entry = reg.domains[name];
  const hosts = loadHosts();
  return {
    registered: Boolean(entry),
    entry: entry || null,
    host: hosts[name] || (entry && entry.host) || null
  };
}

function registerDomain(name, { title = '' } = {}) {
  const reg = loadRegistry();
  if (reg.domains[name]) throw new Error('this domain is already registered on this machine');
  reg.domains[name] = {
    name,
    key: null,
    fingerprint: null,
    created: new Date().toISOString(),
    title,
    root: null,
    host: null
  };
  saveRegistry(reg);
  return reg.domains[name];
}

function commitDomain(name, { key, fingerprint, root, host, title }) {
  const reg = loadRegistry();
  const entry = reg.domains[name];
  if (!entry) throw new Error('the domain is not registered');
  if (key) entry.key = key;
  if (fingerprint) entry.fingerprint = fingerprint;
  if (root) entry.root = root;
  if (host) entry.host = host;
  if (title) entry.title = title;
  saveRegistry(reg);
  if (host) {
    const hosts = loadHosts();
    hosts[name] = host;
    saveHosts(hosts);
  }
  if (fingerprint) {
    const trust = loadTrust();
    trust[name] = fingerprint;
    saveTrust(trust);
  }
  return entry;
}

function removeDomain(name) {
  const reg = loadRegistry();
  if (!reg.domains[name]) throw new Error('no such domain in the local registry');
  delete reg.domains[name];
  saveRegistry(reg);
  const hosts = loadHosts();
  delete hosts[name];
  saveHosts(hosts);
  const trust = loadTrust();
  delete trust[name];
  saveTrust(trust);
}

function listDomains() {
  const reg = loadRegistry();
  const hosts = loadHosts();
  return Object.values(reg.domains)
    .map((entry) => ({ ...entry, host: hosts[entry.name] || entry.host }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function addPeer(endpoint) {
  const peers = loadPeers();
  if (!peers.includes(endpoint)) {
    const stored = readJson(FILES.peers, []);
    stored.push(endpoint);
    writeJson(FILES.peers, stored);
  }
  return loadPeers();
}

module.exports = {
  loadViewer,
  saveViewer,
  clearViewer,
  HOME,
  FILES,
  TLD,
  DEFAULT_PORT,
  RESERVED,
  ensureHome,
  loadRegistry,
  saveRegistry,
  loadHosts,
  saveHosts,
  loadTrust,
  saveTrust,
  loadPeers,
  loadConfig,
  saveConfig,
  normalizeName,
  domainState,
  registerDomain,
  commitDomain,
  removeDomain,
  listDomains,
  addPeer,
  readJson,
  writeJson
};
