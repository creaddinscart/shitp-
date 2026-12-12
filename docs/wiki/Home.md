# shitp://

A transport where the hostname is encrypted, not announced.

```
http://    everything in the clear, including the hostname
https://   body encrypted, hostname still in DNS and in the ClientHello
shitp://   everything encrypted, hostname included
```

SHITP is a protocol, a reference client, and a namespace with no registrars, no certificate
authorities and no hosting providers. A domain is a 1024-bit key. Whoever holds the key is the
host, and the page is served by that machine.

Made by [SHITP STUDIO](https://www.shit.pub/studio/). Licence: SHITP-NL-1.0.

---

## Start here

| Page | What it covers |
|---|---|
| [What shitp:// is](What-shitp-is) | The idea, and how it differs from https |
| [Getting started](Getting-Started) | Install, register a name, open your first page |
| [Commands](Commands) | Every subcommand with its flags |
| [Protocol](Protocol) | Handshake, record layer, key derivation |
| [Deployment](Deployment) | Publish a domain on a machine with a public address |
| [Security model](Security-Model) | What it protects, and what it does not |
| [FAQ](FAQ) | The questions this design invites |
| [Contributing](Contributing) | How to work on it, and what is open in 1.0 |

---

## The one thing to understand

A browser cannot open `shitp://`. Safari and Chrome implement `http` and `https` and will treat
anything else as a search term. That is not a limitation of the network, it is why the reference
client ships a viewer: a loopback-only, token-locked window that decrypts the page and renders it.

```bash
shitp open shitp://www.shit.pub
```

The viewer binds to `127.0.0.1`, prints one URL containing a per-session token, and opens it.
Nothing on the network can reach that window.

## Status

1.0 is a working reference implementation, not a finished product. It runs, it is tested end to
end, and it has documented limits:

- one domain per port
- one request per connection
- no revocation
- no traffic padding, so page size is still observable
- name resolution leaks the address of the edge you connect to

These are listed honestly in [Protocol](Protocol) and [Security-Model](Security-Model) rather than
glossed over. If you want to work on any of them, see [Contributing](Contributing).
