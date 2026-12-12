# Contributing

The project is small enough to read in an afternoon: about 3,700 lines of dependency-free Node
across eleven files. That is deliberate, and keeping it that way is a contribution in itself.

## Layout

| Path | Role |
|---|---|
| `src/crypto.js` | 1024-bit domain key, HKDF derivation, X25519, Ed25519, ChaCha20-Poly1305 |
| `src/transport.js` | the four-message handshake and the record layer |
| `src/server.js` | the edge: listen, prove identity, serve a document root |
| `src/client.js` | resolve, handshake, request, availability probe |
| `src/registry.js` | `~/.shitp`: domains, keys, host map, trust store, peers, viewer state |
| `src/viewer.js` | loopback-only, token-locked renderer |
| `src/viewer-ui.html` | the viewer's interface |
| `src/cli.js` | the `shitp` command |
| `bin/shitp.js` | entry point |
| `test/e2e.js` | end-to-end tests, run with `node test/e2e.js` |
| `examples/` | two sites served over the protocol |

## Before sending a change

```bash
node test/e2e.js
```

It must print `14/14 passed`. The suite starts real edges on loopback ports, performs real
handshakes, and checks the failures too: wrong domain, missing page, local-mode isolation, and the
availability probe in both directions.

There is no linter and no build step. If a change needs a dependency, it is probably the wrong change
— the zero-dependency property is what makes the reference implementation auditable.

## Style

- English everywhere: code, comments, output, documentation. No comments explaining what a line does;
  comments explain why a decision was made.
- No emoji, no decoration in output. The CLI prints facts.
- Errors say what failed and what to do next.
- A new behaviour that a user can reach needs a line in the wiki, not only in the commit message.

## What is open in 1.1

In the order they would actually help:

### 1. Port multiplexing

Right now one edge serves one domain on one port. Clients already send the domain inside HS3 and the
edge already proves a static key, so the pieces exist: the edge would hold several identities, read
the route block, then select the identity whose proof the client expects. The hard part is doing it
without turning HS3 into an oracle that reveals which domains exist on a machine.

### 2. A name system that does not leak

Today a client finds an edge through an explicit endpoint or a local host map. A distributed lookup
would make names usable without out-of-band knowledge, but a naive version reveals which edge you
asked about, which is most of the metadata SHITP exists to remove. Any proposal has to be judged
against that.

### 3. Traffic padding

Page size is still visible as a byte count. Fixed-size records with padding would hide it at the cost
of bandwidth. A simple version: pad every body record to a multiple of 4 KB, and pad the response to
a coarse bucket.

### 4. Connection reuse

One request per connection keeps the state machine small and costs a full handshake per page. A
request counter in the record header, with a limit, would allow keep-alive without opening a
multiplexing attack surface.

### 5. A second implementation

The wire format is documented byte by byte in `docs/SPEC.md`, and nothing depends on Node. A Go or
Rust client that interoperates with this one would prove the specification is real rather than a
description of one codebase.

## Reporting a security issue

Do not open a public issue for a protocol flaw. Send it to the address on the official site with
enough detail to reproduce, and give a reasonable window before publication. Confirmed issues get a
line in the release notes and, where relevant, a note in [Security-Model](Security-Model).

## Licence

SHITP-NL-1.0. Reading a page, registering a name, running an edge and modifying the code are all
free. The conditions are about attribution: do not present a derivative as the official
implementation, and do not trade in domains for which the buyer receives no key. Contributions are
accepted under the same terms.
