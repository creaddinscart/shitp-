# Protocol

This page is the summary. `docs/SPEC.md` in the repository is normative, with every field and offset.

## Keys

A domain key is 128 bytes, 1024 bits, encoded as `SHITP1-` followed by base32 groups:

```
SHITP1-5zmxcnb-cd446op-d7rgiaz-...
```

Everything else is derived from it with HKDF:

```
seed (128 B)
  |
  +- HKDF(info="shitp/1.0/transport") -> X25519 keypair   used for the static handshake key
  +- HKDF(info="shitp/1.0/identity")  -> Ed25519 keypair  used to sign the handshake
```

The public identity is the SHA-256 of the Ed25519 public key, printed as `shp1-` base32. That string
is the fingerprint a client pins.

## Handshake

Four messages, binary, no text framing.

| Message | Direction | Size | Contents |
|---|---|---|---|
| HS1 | client to edge | 40 B | magic `SH1`, version, flags, ephemeral X25519 public key |
| HS2 | edge to client | 135 B | magic, version, ephemeral public key, static public key, Ed25519 signature over the transcript |
| HS3 | client to edge | variable | sealed route block: the requested hostname and path |
| HS4 | edge to client | variable | sealed decision: served, unknown domain, or local-only refusal |

The route block is sealed with the session key, so the hostname only exists in plaintext inside the
two endpoints. An observer sees the two addresses from the TCP connection and nothing about which
site is being requested.

Session keys come from the X25519 shared secret between the client's ephemeral key and the edge's
ephemeral key, bound to both public keys, then split into client-to-edge and edge-to-client keys.

## Records

After HS4, each direction is a sequence of records:

```
  length (4 B, big endian)
  ciphertext (ChaCha20-Poly1305, counter nonce, 16 B tag)
```

One request per connection: the client sends a request record, the edge answers with one or more
body records, then either side closes. There is no keep-alive and no pipelining in 1.0.

## Identity and trust

There is no certificate authority. Identity is proved by the signature in HS2 and remembered by the
client:

1. On the first connection to a domain, the fingerprint is stored in `~/.shitp/trust.json`.
2. Every later connection is checked against it.
3. A mismatch raises an error and is never accepted silently.

This is trust on first use. It detects a changed host after the fact, and it cannot help you on the
very first connection — if you reach the wrong edge first, you pin the wrong key. The mitigation is
social: fingerprints are published, compared on a second channel, or read with `shitp fetch` on a
machine you already trust.

## Names and resolution

`.web` is not in the public DNS. A client finds an edge in one of three ways:

| Method | How | Leaks |
|---|---|---|
| explicit endpoint | `shitp://hello.web@203.0.113.10:4437/` | nothing beyond the address you typed |
| local host map | `~/.shitp/hosts.json`, written by `register` and `bind` | nothing |
| probing peers | connect to each known edge and ask | reveals that you connected to each peer |

There is no distributed name system in 1.0. A name is discovered because someone told you where it
lives, or because you already know it locally.

## Availability probing

`shitp check` is not a database query. The client opens a handshake to each known edge, sends a route
block for the name, and reads the decision:

- an edge answers "served" → the name is taken
- no edge answers for it → the name is reported free

The consequence is that availability is only as accurate as the peer list. A name served by an edge
nobody knows about will be reported free.

## Deliberate limits in 1.0

| Limit | Why it exists | Cost |
|---|---|---|
| one domain per port | the hostname is encrypted, so there is no server name to route on | ports are a scarce resource |
| one request per connection | keeps the state machine small | latency per page |
| no traffic padding | nothing is padded in 1.0 | page size is observable |
| no revocation | there is no authority to revoke | a stolen key stays valid until the host stops using it |
| no name system | avoids building a global registry | discovery is manual |

## Interoperability

The wire format is fixed and documented, so a second implementation is possible in any language with
X25519, Ed25519, HKDF-SHA256 and ChaCha20-Poly1305. Nothing in the protocol depends on Node.
