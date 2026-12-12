'use strict';

const crypto = require('crypto');

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const X_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const X_SPKI = Buffer.from('302a300506032b656e032100', 'hex');

const KEY_BITS = 1024;
const KEY_BYTES = KEY_BITS / 8;
const KEY_PREFIX = 'SHITP1-';
const FP_PREFIX = 'shp1-';

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of str) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateDomainKey() {
  const seed = crypto.randomBytes(KEY_BYTES);
  return { seed, encoded: encodeDomainKey(seed) };
}

function encodeDomainKey(seed) {
  if (seed.length !== KEY_BYTES) throw new Error('domain key must be ' + KEY_BITS + ' bits');
  const body = base32Encode(seed).match(/.{1,7}/g).join('-');
  return KEY_PREFIX + body;
}

function decodeDomainKey(encoded) {
  const clean = String(encoded).trim();
  if (!clean.startsWith(KEY_PREFIX)) throw new Error('domain key must start with ' + KEY_PREFIX);
  const seed = base32Decode(clean.slice(KEY_PREFIX.length).replace(/-/g, ''));
  if (seed.length !== KEY_BYTES) throw new Error('domain key must be ' + KEY_BITS + ' bits');
  return seed;
}

function fingerprintOf(rawPublic) {
  return FP_PREFIX + base32Encode(crypto.createHash('sha256').update(rawPublic).digest()).slice(0, 46);
}

function deriveIdentity(seed) {
  if (!Buffer.isBuffer(seed) || seed.length !== KEY_BYTES) {
    throw new Error('domain key must be ' + KEY_BITS + ' bits');
  }
  const hsSeed = Buffer.from(crypto.hkdfSync('sha256', seed, Buffer.from('shitp/1.0/seed'), Buffer.from('transport'), 32));
  const idSeed = Buffer.from(crypto.hkdfSync('sha256', seed, Buffer.from('shitp/1.0/seed'), Buffer.from('identity'), 32));
  const xPrivate = crypto.createPrivateKey({ key: Buffer.concat([X_PKCS8, hsSeed]), format: 'der', type: 'pkcs8' });
  const idPrivate = crypto.createPrivateKey({ key: Buffer.concat([ED_PKCS8, idSeed]), format: 'der', type: 'pkcs8' });
  const xPublicRaw = Buffer.from(crypto.createPublicKey(xPrivate).export({ format: 'der', type: 'spki' })).subarray(-32);
  const idPublicRaw = Buffer.from(crypto.createPublicKey(idPrivate).export({ format: 'der', type: 'spki' })).subarray(-32);
  return {
    xPrivate,
    xPublicRaw,
    idPrivate,
    idPublicRaw,
    fingerprint: fingerprintOf(idPublicRaw)
  };
}

function rawToX25519Public(raw) {
  return crypto.createPublicKey({ key: Buffer.concat([X_SPKI, raw]), format: 'der', type: 'spki' });
}

function rawToEd25519Public(raw) {
  return crypto.createPublicKey({ key: Buffer.concat([ED_SPKI, raw]), format: 'der', type: 'spki' });
}

function newEphemeral() {
  const pair = crypto.generateKeyPairSync('x25519');
  const raw = Buffer.from(pair.publicKey.export({ format: 'der', type: 'spki' })).subarray(-32);
  return { privateKey: pair.privateKey, publicRaw: raw };
}

function deriveSessionKeys(shared, clientEph, serverEph) {
  const salt = Buffer.concat([clientEph, serverEph]);
  return {
    c2s: Buffer.from(crypto.hkdfSync('sha256', shared, salt, Buffer.from('shitp/1.0/c2s'), 32)),
    s2c: Buffer.from(crypto.hkdfSync('sha256', shared, salt, Buffer.from('shitp/1.0/s2c'), 32))
  };
}

function nonceFor(counter) {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(counter), 4);
  return nonce;
}

function seal(key, counter, plaintext) {
  const cipher = crypto.createCipheriv('chacha20-poly1305', key, nonceFor(counter), { authTagLength: 16 });
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([body, cipher.getAuthTag()]);
}

function open(key, counter, sealed) {
  if (sealed.length < 16) throw new Error('record too short');
  const tag = sealed.subarray(sealed.length - 16);
  const body = sealed.subarray(0, sealed.length - 16);
  const decipher = crypto.createDecipheriv('chacha20-poly1305', key, nonceFor(counter), { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

function randomToken(bytes = 24) {
  return base32Encode(crypto.randomBytes(bytes));
}

module.exports = {
  KEY_BITS,
  KEY_BYTES,
  KEY_PREFIX,
  FP_PREFIX,
  base32Encode,
  base32Decode,
  generateDomainKey,
  encodeDomainKey,
  decodeDomainKey,
  deriveIdentity,
  fingerprintOf,
  rawToX25519Public,
  rawToEd25519Public,
  newEphemeral,
  deriveSessionKeys,
  seal,
  open,
  randomToken
};
