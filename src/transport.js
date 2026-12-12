'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const sc = require('./crypto');

const MAGIC = Buffer.from('SHITP1', 'ascii');
const VERSION = '1.0';
const MSG_HELLO = 1;
const MSG_ACCEPT = 2;
const MSG_ROUTE = 3;
const MSG_READY = 4;
const MAX_FRAME = 16 * 1024 * 1024;

class FramedSocket extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.fail(new Error('connection closed by peer')));
    socket.on('error', (err) => this.fail(err));
    socket.on('timeout', () => this.fail(new Error('connection timed out')));
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const len = this.buffer.readUInt32BE(0);
      if (len > MAX_FRAME) return this.fail(new Error('frame exceeds limit'));
      if (this.buffer.length < 4 + len) return;
      const payload = this.buffer.subarray(4, 4 + len);
      this.buffer = this.buffer.subarray(4 + len);
      this.deliver(payload);
    }
  }

  deliver(payload) {
    const waiter = this.waiters.shift();
    if (waiter) waiter.resolve(payload);
    else this.queue.push(payload);
  }

  fail(err) {
    if (this.closed) return;
    this.closed = true;
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) waiter.reject(err);
  }

  read() {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    if (this.closed) return Promise.reject(new Error('channel closed'));
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  write(payload) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(payload.length);
    this.socket.write(Buffer.concat([len, payload]));
  }

  close() {
    this.closed = true;
    this.socket.destroy();
  }
}

class RecordChannel {
  constructor(framed, keys) {
    this.framed = framed;
    this.sendKey = keys.c2s;
    this.recvKey = keys.s2c;
    this.sendCounter = 1;
    this.recvCounter = 1;
  }

  static reversed(framed, keys) {
    const channel = new RecordChannel(framed, { c2s: keys.s2c, s2c: keys.c2s });
    return channel;
  }

  async send(obj) {
    const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
    this.framed.write(sc.seal(this.sendKey, this.sendCounter++, plaintext));
  }

  async receive() {
    const sealed = await this.framed.read();
    const plaintext = sc.open(this.recvKey, this.recvCounter++, sealed);
    return JSON.parse(plaintext.toString('utf8'));
  }
}

function helloPacket(ephRaw, flags) {
  const head = Buffer.alloc(MAGIC.length + 2);
  MAGIC.copy(head, 0);
  head.writeUInt8(MSG_HELLO, MAGIC.length);
  head.writeUInt8(flags, MAGIC.length + 1);
  return Buffer.concat([head, ephRaw]);
}

function acceptPacket(serverEph, staticRaw, signature) {
  const head = Buffer.alloc(MAGIC.length + 1);
  MAGIC.copy(head, 0);
  head.writeUInt8(MSG_ACCEPT, MAGIC.length);
  return Buffer.concat([head, serverEph, staticRaw, signature]);
}

function signTranscript(identity, clientEph, serverEph) {
  const data = Buffer.concat([MAGIC, clientEph, serverEph, Buffer.from('shitp/1.0/transcript')]);
  return crypto.sign(null, data, identity.idPrivate);
}

function verifyTranscript(staticRaw, signature, clientEph, serverEph) {
  const data = Buffer.concat([MAGIC, clientEph, serverEph, Buffer.from('shitp/1.0/transcript')]);
  try {
    return crypto.verify(null, data, sc.rawToEd25519Public(staticRaw), signature);
  } catch (err) {
    return false;
  }
}

function handshakeKeys(myEph, peerEphRaw, clientEph, serverEph) {
  const shared = crypto.diffieHellman({ privateKey: myEph.privateKey, publicKey: sc.rawToX25519Public(peerEphRaw) });
  return { shared, keys: sc.deriveSessionKeys(shared, clientEph, serverEph) };
}

async function clientHandshake(socket, { hostname, expectFingerprint, local, timeout = 12000 }) {
  socket.setTimeout(timeout);
  const framed = new FramedSocket(socket);
  const eph = sc.newEphemeral();
  framed.write(helloPacket(eph.publicRaw, local ? 1 : 0));
  const accept = await framed.read();
  if (accept.length !== MAGIC.length + 1 + 32 + 32 + 64) throw new Error('malformed SHITP accept');
  if (!accept.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not a SHITP endpoint');
  if (accept.readUInt8(MAGIC.length) !== MSG_ACCEPT) throw new Error('unexpected handshake message');
  const off = MAGIC.length + 1;
  const serverEph = accept.subarray(off, off + 32);
  const staticRaw = accept.subarray(off + 32, off + 64);
  const signature = accept.subarray(off + 64, off + 128);
  const zero = Buffer.alloc(32);
  if (!local) {
    if (!verifyTranscript(staticRaw, signature, eph.publicRaw, serverEph)) throw new Error('server identity proof failed');
  }
  const { keys } = handshakeKeys(eph, serverEph, eph.publicRaw, serverEph);
  const channel = new RecordChannel(framed, keys);
  const routePlain = Buffer.from(JSON.stringify({ v: VERSION, host: hostname, path: '/__shitp/route' }), 'utf8');
  framed.write(sc.seal(keys.c2s, 0, routePlain));
  const readySealed = await framed.read();
  const ready = JSON.parse(sc.open(keys.s2c, 0, readySealed).toString('utf8'));
  const fingerprint = local ? null : sc.fingerprintOf(staticRaw);
  return {
    framed,
    channel,
    ready,
    fingerprint,
    fingerprintMismatch: Boolean(expectFingerprint && fingerprint && expectFingerprint !== fingerprint)
  };
}

async function serverHandshake(socket, { identity, domain, local }) {
  socket.setTimeout(20000);
  const framed = new FramedSocket(socket);
  const hello = await framed.read();
  if (hello.length !== MAGIC.length + 2 + 32) throw new Error('malformed SHITP hello');
  if (!hello.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not a SHITP client');
  if (hello.readUInt8(MAGIC.length) !== MSG_HELLO) throw new Error('unexpected handshake message');
  const flags = hello.readUInt8(MAGIC.length + 1);
  if (local && (flags & 1) === 0) throw new Error('local edge refuses non-local clients');
  const clientEph = hello.subarray(MAGIC.length + 2);
  const eph = sc.newEphemeral();
  const { keys } = handshakeKeys(eph, clientEph, clientEph, eph.publicRaw);
  const signature = local ? Buffer.alloc(64) : signTranscript(identity, clientEph, eph.publicRaw);
  const staticRaw = local ? Buffer.alloc(32) : identity.idPublicRaw;
  framed.write(acceptPacket(eph.publicRaw, staticRaw, signature));
  const routeSealed = await framed.read();
  const route = JSON.parse(sc.open(keys.c2s, 0, routeSealed).toString('utf8'));
  const host = String(route.host || '').toLowerCase();
  const matched = local
    ? host === 'localhost' || host === '127.0.0.1' || host === ''
    : host === domain;
  const status = matched ? 'ok' : 'unknown-domain';
  framed.write(sc.seal(keys.s2c, 0, Buffer.from(JSON.stringify({
    v: VERSION,
    status,
    domain: local ? 'localhost' : domain,
    fingerprint: local ? null : identity.fingerprint,
    local: Boolean(local),
    peer: socket.remoteAddress
  }), 'utf8')));
  const channel = RecordChannel.reversed(framed, keys);
  return { framed, channel, status, matched, flags, host };
}

module.exports = {
  MAGIC,
  VERSION,
  FramedSocket,
  RecordChannel,
  clientHandshake,
  serverHandshake
};
