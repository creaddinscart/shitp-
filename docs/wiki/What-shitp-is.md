# What shitp:// is

## The problem with https, precisely

https protects the content of a page and leaves its address in the open. When you open a page:

1. Your resolver asks for the hostname in plaintext, so the resolver knows the site.
2. Your connection carries a TLS ClientHello containing that hostname in plaintext, so every
   router on the path, and every middlebox that logs handshakes, knows the site.
3. Only after that does encryption begin.

In practice this means a network operator can build a complete list of the sites you visit without
breaking a single cipher.

## What shitp:// changes

SHITP encrypts from the first byte after TCP, and the hostname travels inside that envelope.

```
HS1  client -> edge    a hello, an ephemeral X25519 public key
HS2  edge -> client    an accept, keys, and a signature proving identity
HS3  client -> edge    the route block: which domain is being requested   <- sealed
HS4  edge -> client    the decision: served, or unknown domain            <- sealed
```

The middle observes a TCP connection between two addresses and a number of bytes. It does not
observe a hostname, a path, a status code, or a content type.

## Three consequences

**A domain is a key.** There is no registry to file with, because there is no authority that could
allocate a name. Registration happens on your own machine: a 1024-bit seed is generated, stored,
and from it the transport and signing keys are derived. Two machines holding the same seed are the
same domain.

**A domain is its own host.** There is no hosting provider in the path, so there is nobody who can
serve a different page under your name, and nobody who can take the name away. You run an edge on
a machine you control, point it at a directory, and that is the site.

**Browsers cannot open it.** A new scheme needs a client. SHITP ships a viewer that runs beside
your terminal: loopback only, token locked, decrypting each page before rendering it. This is not a
workaround for a missing feature, it is the only way a scheme that browsers do not implement can be
usable.

## Compared with https

| | http | https | shitp:// |
|---|---|---|---|
| body encrypted | no | yes | yes |
| hostname private | no | no | yes |
| identity issued by | nobody | certificate authority | the domain key itself |
| can be revoked by a third party | n/a | yes | no |
| served by | any host | any host | the machine holding the key |
| works in a stock browser | yes | yes | no, needs the viewer |
| port | 80 | 443 | 4437 by default |

## Compared with other private transports

Tor and similar networks hide the destination by relaying through several hops operated by
volunteers. SHITP does not relay. It assumes the two ends can reach each other directly and only
removes the information the middle would otherwise read. That makes it cheap to run, and it means
it does not hide the pair of addresses involved. See [Security-Model](Security-Model) for the exact
boundary.

## What it is not

- Not a replacement for https on the public web. The public web needs names that anyone can
  resolve, and SHITP deliberately has no global resolution.
- Not anonymity software. It hides what you asked for, not that you connected.
- Not a certificate authority. Identity is a key you hold, verified by trust on first use.

## Where to go next

- [Getting started](Getting-Started) to have a page running in a few minutes.
- [Protocol](Protocol) for the byte layout.
- [Security-Model](Security-Model) for the threat model and the gaps.
