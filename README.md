# SHITP STUDIO 1.0

A transport where the hostname is encrypted, not announced.

```
http://    everything in the clear
https://   body encrypted, hostname in the ClientHello
shitp://   everything encrypted, including the hostname
```

Authority: `https://www.shit.pub` · License: SHITP-NL-1.0 · Namespace: `.web` · Port: `4437`

---

## Why

A router or an ISP sees three things when you open a normal page: a source IP, a destination
IP, and — in the TLS ClientHello — the hostname you asked for. SHITP moves the hostname
inside the encrypted envelope. What is left for the middle to observe is a TCP connection
between two addresses carrying opaque bytes.

There is no plaintext mode and no downgrade negotiation. The transport is either sealed or
it does not start.

## What this repository is

A working reference implementation, no dependencies beyond Node:

| piece | file | role |
|---|---|---|
| key material | `src/crypto.js` | 1024-bit Domain Key, HKDF derivation, X25519 + Ed25519, ChaCha20-Poly1305 |
| transport | `src/transport.js` | four-message handshake, sealed route block, record framing |
| edge | `src/server.js` | listens, proves identity, serves a document root |
| client | `src/client.js` | resolve, handshake, request, availability probe |
| registry | `src/registry.js` | `~/.shitp` — domains, keys, host map, trust store, peers |
| viewer | `src/viewer.js` | loopback-only, token-locked renderer, because browsers reject `shitp://` |
| CLI | `src/cli.js` | `shitp` |

## Documentation

| Where | What |
|---|---|
| `docs/wiki/` | the wiki, ready to paste into GitHub: concept, getting started, commands, protocol, deployment, security model, FAQ, contributing |
| `docs/SPEC.md` | normative wire format, every field and offset |
| `docs/DEPLOY.md` | public server deployment, systemd unit, troubleshooting |
| `docs/NGINX.md` | three layer-4 topologies and why SNI routing cannot work |
| `docs/QUICKSTART-zh.md` | Chinese quick start |

## Install

```bash
git clone https://github.com/creaddinscart/shitp-studio
cd shitp-studio
npm install -g .
shitp doctor
```

Node 18+ is the only requirement. `shitp doctor` verifies the cipher availability, the
keystore permissions, and the registry.

## Five commands

```bash
# 1. is the name taken?
shitp check studio.web

# 2. take it. a 1024-bit key is minted on this machine
shitp register studio.web --root ./site

# 3. serve it
shitp serve studio.web --root ./site --port 4437

# 4. look at it
shitp open shitp://studio.web

# 5. or read it in the terminal
shitp fetch shitp://studio.web/
```

Availability answers are deliberately literal:

```
$ shitp check studio.web
抱歉，这个域名貌似已被注册。

$ shitp check myname.web
是的，趁别人没注册前开始注册吧！
```

## Local, before you own a public IP

```bash
shitp serve --local --root ./examples --port 4437
shitp open shitp://localhost:4437
```

A local edge binds `127.0.0.1`, accepts only loopback peers, and refuses any client that did
not announce local mode. `localhost.web` is unregistrable at the parser level, not by
policy. The viewer is loopback-only and carries a per-session token, so nobody on your LAN
can read it.

Plain browsers cannot open `shitp://` — they only implement http and https. That is why the
client ships a renderer: `shitp open` starts it on `127.0.0.1:7677` and opens it for you.

## Publishing to a real server

```bash
# on your machine
shitp register myname.web --root ./site        # prints SHITP1-...

# on the server
shitp bind myname.web                          # paste the key
shitp serve myname.web --root /var/www/myname --port 4437 --host 0.0.0.0
```

Full walkthrough: [`docs/DEPLOY.md`](docs/DEPLOY.md).
nginx coexistence: [`docs/NGINX.md`](docs/NGINX.md).
Wire format: [`docs/SPEC.md`](docs/SPEC.md).
中文快速上手: [`docs/QUICKSTART-zh.md`](docs/QUICKSTART-zh.md).

## Commands

| command | what it does |
|---|---|
| `shitp check <name.web>` | probe every known edge; prints taken or free |
| `shitp register <name.web>` | mint a Domain Key, write the local registry |
| `shitp list` | domains on this machine, with fingerprints |
| `shitp key <name.web>` | print the key to paste elsewhere |
| `shitp bind <name.web>` | paste a key onto this machine, deriving the identity |
| `shitp serve <name.web> --root <dir>` | run an edge for that domain |
| `shitp serve --local --port 4437` | loopback-only edge for development |
| `shitp open [shitp://…]` | start the renderer and open the page |
| `shitp fetch [shitp://…]` | fetch and decode a page into stdout |
| `shitp peers [add <ip:port>]` | edges consulted when probing availability |
| `shitp drop <name.web>` | remove from the local registry |
| `shitp doctor` | self-check |

## State on disk

```
~/.shitp/registry.json   domains, keys, fingerprints, roots
~/.shitp/hosts.json      name -> ip:port resolution
~/.shitp/trust.json      fingerprint pinning, trust on first use
~/.shitp/peers.json      edges used for availability probes
```

Everything is `0600` inside a `0700` directory. `SHITP_HOME` relocates the whole store,
which is what you want under systemd.

## Honest limits of 1.0

* `.web` is not in the global DNS. Resolution uses an explicit endpoint, a local host map,
  or an S-DNS resolver — and a resolver learns which IP you dial. The name stays sealed; the
  IP does not.
* No certificate authority also means no revocation. The key is the name.
* One domain per port, one request per connection, no ranges or compression.
* No traffic padding, so page size is still guessable from the wire.
* Registration is first-answer-wins with no arbitration layer.

These are documented in `docs/SPEC.md` §6–§10 rather than hidden.

## Test

```bash
node test/e2e.js
```

Fourteen checks: key round-trip, deterministic identity derivation, AEAD tamper rejection,
reserved-name refusal, handshake, sealed fetch, static assets, 404, cross-domain refusal,
path traversal, fingerprint mismatch, availability probe, loopback isolation, registry commit.

## License

SHITP-NL-1.0 — free to use, free to access, free to register, free to fork. One condition:
do not pretend to be the authority, and do not sell a name you do not hold.
See [`LICENSE`](LICENSE).
