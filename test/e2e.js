'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shitp-e2e-'));
process.env.SHITP_HOME = home;

const sc = require('../src/crypto');
const registry = require('../src/registry');
const client = require('../src/client');
const { startServer } = require('../src/server');

const results = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => results.push(['PASS', name]))
    .catch((err) => results.push(['FAIL', name + ' :: ' + err.message]));
}

(async () => {
  const key = sc.generateDomainKey();

  await check('key is 1024 bits and round-trips', () => {
    assert.strictEqual(sc.decodeDomainKey(key.encoded).length, 128);
    assert.strictEqual(sc.decodeDomainKey(key.encoded).equals(key.seed), true);
    assert.ok(key.encoded.startsWith('SHITP1-'));
  });

  await check('identity derivation is deterministic', () => {
    const a = sc.deriveIdentity(key.seed);
    const b = sc.deriveIdentity(sc.decodeDomainKey(key.encoded));
    assert.strictEqual(a.fingerprint, b.fingerprint);
    assert.strictEqual(a.idPublicRaw.equals(b.idPublicRaw), true);
    assert.ok(a.fingerprint.startsWith('shp1-'));
  });

  await check('record layer rejects tampering', () => {
    const k = Buffer.alloc(32, 9);
    const sealed = sc.seal(k, 3, Buffer.from('payload'));
    assert.strictEqual(sc.open(k, 3, sealed).toString(), 'payload');
    sealed[2] ^= 0xff;
    assert.throws(() => sc.open(k, 3, sealed));
  });

  await check('reserved and malformed names are refused', () => {
    assert.throws(() => registry.normalizeName('localhost'));
    assert.throws(() => registry.normalizeName('localhost.web'));
    assert.throws(() => registry.normalizeName('name.com'));
    assert.throws(() => registry.normalizeName('bad_name.web'));
    assert.strictEqual(registry.normalizeName('shitp://Hello.Web'), 'hello.web');
  });

  const identity = sc.deriveIdentity(key.seed);
  const root = path.join(__dirname, '..', 'examples', 'hello.web');
  let server;

  await check('named edge comes up', async () => {
    server = await startServer({ identity, domain: 'hello.web', root, port: 14437, host: '127.0.0.1' });
    assert.strictEqual(server.port, 14437);
  });

  await check('page is fetched through the sealed channel', async () => {
    const r = await client.fetchUrl('shitp://hello.web@127.0.0.1:14437/');
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.toString().includes('hello'));
    assert.strictEqual(r.fingerprint, identity.fingerprint);
    assert.strictEqual(r.mismatch, false);
  });

  await check('sub-pages and static assets resolve', async () => {
    const page = await client.fetchUrl('shitp://hello.web@127.0.0.1:14437/notes.html');
    const css = await client.fetchUrl('shitp://hello.web@127.0.0.1:14437/style.css');
    assert.strictEqual(page.status, 200);
    assert.strictEqual(css.status, 200);
    assert.ok(css.headers['content-type'].includes('text/css'));
  });

  await check('missing page returns the edge 404', async () => {
    const r = await client.fetchUrl('shitp://hello.web@127.0.0.1:14437/absent');
    assert.strictEqual(r.status, 404);
  });

  await check('an edge refuses a name it does not hold', async () => {
    await assert.rejects(() => client.fetchUrl('shitp://other.web@127.0.0.1:14437/'), (err) => err.code === 'UNKNOWN_DOMAIN');
  });

  await check('traversal outside the document root is blocked', async () => {
    const r = await client.fetchUrl('shitp://hello.web@127.0.0.1:14437/../../etc/passwd');
    assert.strictEqual(r.status, 404);
  });

  await check('trust store flags a fingerprint mismatch', async () => {
    const r = await client.fetchUrl('shitp://hello.web@127.0.0.1:14437/', { expectFingerprint: 'shp1-wrong' });
    assert.strictEqual(r.mismatch, true);
  });

  await check('availability probe reports a served name as taken', async () => {
    registry.writeJson(registry.FILES.peers, ['127.0.0.1:14437']);
    const taken = await client.probe('hello.web');
    assert.strictEqual(taken.state, 'taken');
    const free = await client.probe('plainly-unused.web');
    assert.strictEqual(free.state, 'free');
  });

  await server.close();

  await check('local edge answers localhost only', async () => {
    const local = await startServer({ identity: null, domain: 'localhost', root: path.join(__dirname, '..', 'examples'), port: 14438, host: '127.0.0.1', local: true });
    const ok = await client.fetchUrl('shitp://localhost:14438/hello.web/');
    assert.strictEqual(ok.status, 200);
    await assert.rejects(() => client.fetchUrl('shitp://hello.web@127.0.0.1:14438/'), () => true);
    await local.close();
  });

  await check('registry commits and exports a bound domain', () => {
    registry.registerDomain('demo.web', {});
    const entry = registry.commitDomain('demo.web', { key: key.encoded, fingerprint: identity.fingerprint, root, host: '127.0.0.1:14437' });
    assert.strictEqual(entry.fingerprint, identity.fingerprint);
    assert.strictEqual(registry.loadHosts()['demo.web'], '127.0.0.1:14437');
    assert.strictEqual(registry.loadTrust()['demo.web'], identity.fingerprint);
  });

  const pad = Math.max(...results.map((r) => r[0].length));
  for (const [state, name] of results) {
    console.log('  ' + state.padEnd(pad) + '  ' + name);
  }
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log('\n  ' + (results.length - failed) + '/' + results.length + ' passed');
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
