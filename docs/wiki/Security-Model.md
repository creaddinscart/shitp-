# Security model

Read this before deciding what shitp:// is good for. The honest answer is narrower than the pitch
and more useful than a promise.

## What is hidden

**The hostname.** This is the whole point. It is not in DNS, not in a ClientHello, and not in any
header. It exists as plaintext only inside the client and the edge.

**Paths, status codes, content types, and the body.** All sealed after HS4.

**The page structure**, in the sense that a passive observer cannot tell a 404 from a 200.

## What is not hidden

**The pair of addresses.** If you connect to an edge, your network sees that your address opened a
TCP connection to that address, when, for how long, and how many bytes moved. SHITP does not relay,
so it does not hide this.

**The size of the page**, within a small constant. Nothing is padded in 1.0, so a 40 KB page and a
4 KB page are distinguishable by byte count.

**Timing.** Request and response timings are visible as they are for any TCP stream.

**What you typed.** If you reached the domain through an explicit `shitp://name.web@ip:port` URL,
the address came from somewhere — a chat message, a bookmark, a file — and that somewhere is
outside the protocol.

## Threat model, concretely

| Adversary | Can it see the site you visit? | Notes |
|---|---|---|
| Passive network tap on the path | no | sees addresses, bytes, timing |
| Your ISP's DNS resolver | no | no query is made for `.web` |
| A logging middlebox that parses TLS | no | there is no TLS and no server name |
| The network operator of the edge | yes | they run the server; the pages are on their disk |
| Someone who has your domain key | yes | the key is the domain; treat it as a private key |
| Someone who served you the page | yes | they wrote it |

The last three are not weaknesses of the transport, they are the definition of who the parties are.
A transport cannot hide a page from the machine that serves it.

## Trust on first use

Identity is a key, not a certificate. The first time you talk to a domain, the client records the
fingerprint in `~/.shitp/trust.json` and checks every later connection against it.

What this gives you: a changed host is detected, loudly, and the connection is not silently accepted.

What it does not give you: protection on the very first connection. If you are directed to the wrong
edge before you have any expectation of the right one, you pin the wrong key and every later
connection agrees with it.

Mitigations in practice:

- publish the fingerprint where people can compare it (`shitp key name.web` prints it)
- compare it over a second channel
- fetch it once from a machine you trust, then pin

## Replay and downgrade

There is no plaintext mode, so there is nothing to downgrade to. HS1 carries a version byte and a
mismatch aborts the connection rather than falling back.

Each connection uses fresh ephemeral keys, so a recorded handshake cannot be replayed to establish a
new session.

## Denial of service

An edge will accept a handshake from anyone who can reach the port. 1.0 has no rate limiting, no
proof of work, and no client authentication before the handshake. A public edge is as exposed as any
other public TCP service.

If you need this, put the port behind a firewall rule set that limits connections per address, or
run the edge behind a front end that does. See [Deployment](Deployment).

## The viewer

The viewer is a local http server, and it is the single most sensitive part of the system, because it
is the only component with a decrypted page in memory and a socket open.

Its protections:

- binds to `127.0.0.1` only
- requires a per-session token, and answers `401` to everything else
- the token is written into the URL and into a `HttpOnly` cookie
- no state is written to disk except the trust store and the registry

Its limits: any process running as your user can read the token from memory or from `~/.shitp`, and
any process running as your user can talk to the socket. The viewer is not a sandbox between you and
your own machine; it is a lock on the loopback interface.

## Failure modes worth knowing

| Situation | What happens |
|---|---|
| edge unreachable | the viewer renders an error page naming the domain; no retry storm |
| wrong domain served | HS4 returns unknown-domain; the body is never sent to the client |
| fingerprint mismatch | an error is raised; the page is not rendered |
| port busy | `shitp open` moves to the next free port and says so |
| document root missing | `serve` refuses to start and names the path |

## What would change this document

Traffic padding, a name system that does not leak the edge address, revocation, and port multiplexing
would each move a line in the table above. They are open problems in [Contributing](Contributing).
