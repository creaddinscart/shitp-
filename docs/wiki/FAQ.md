# FAQ

### Can Firefox or Chrome open a shitp:// URL?

No, and they will not without an extension or a change to the browser. Browsers implement http and
https; any other scheme is handed to the search bar. This is why the client ships a viewer:

```bash
shitp open shitp://www.shit.pub
```

The viewer is a local window that speaks the protocol, decrypts the page, and renders it. Registering
`shitp://` with a browser would require the browser vendor to implement the scheme, and a browser
that implements it would still need to know how to find `.web` names.

### Why does the URL contain a token and a random port?

The viewer is an http server on `127.0.0.1`, so any local process could talk to it. The token makes
the window usable only by whoever was handed the URL, and the port moves when 7677 is taken. Both
are printed by `shitp open`; neither needs to be remembered.

### Is this Tor?

No. Tor hides which server you reached by relaying through three volunteer hops. SHITP does not
relay: the client connects straight to the edge, and the middle only loses the hostname. The address
pair is still visible. See [Security-Model](Security-Model).

### How is this different from https with ECH?

Encrypted Client Hello, where it is deployed, hides the hostname inside a TLS handshake by encrypting
the inner ClientHello to a key published in DNS. That still requires DNS, a certificate authority,
and a browser that implements ECH and a resolver that supports it.

SHITP removes all three: no DNS, no CA, no browser. The cost is that a domain is a key you have to
manage yourself, and that you need a client.

### Who allocates names?

Nobody. A name exists because a key exists. `shitp register` generates the key on your machine, and
holding it is the only claim recognised. There is no queue, no fee, and no dispute process — also no
way to recover a name whose key was lost.

### Then what does `shitp check` do?

It asks the network whether anybody currently answers for that name. It is a probe, not a registry
lookup, so two people can hold the same name in different places. In practice the first to publish
wins the convention, because clients that reach their edge will pin their key.

### Is `.web` a real top-level domain?

No. `.web` is a naming convention inside SHITP and is not delegated by ICANN. A `name.web` in this
namespace has nothing to do with any application to ICANN, and no public resolver will answer for it.

### What happens if I lose my key?

The domain is gone. There is no recovery path, because there is no authority holding a copy — that is
the direct consequence of having no registrar. Keep the `SHITP1-...` string in at least two places
that are not the server.

### Can I move a domain to another machine?

Yes. `shitp key name.web` on the old machine, then `shitp bind name.web` on the new one and paste it.
The fingerprint stays the same, so clients that pinned it keep working.

### Can two machines serve the same domain?

Technically yes, since they would hold the same key. Clients would reach whichever one they resolve
first, and a client that pinned the other one would see a fingerprint match but different content.
Do not do this.

### Why one domain per port?

Because the hostname is encrypted. A front end cannot route on a name it cannot read, so each edge
owns its port. Multiplexing would need a routing layer inside the encrypted envelope, which is the
first item on the 1.1 list.

### Does it work over IPv6?

Yes. The edge listens on `::` or on an explicit address, and `shitp://name.web@[2001:db8::1]:4437/`
works as an explicit endpoint.

### Why is everything in English?

The protocol, the code, the comments and the documentation are English so that a second
implementation can be written from the specification alone. The two availability answers have a
Chinese variant behind `SHITP_LANG=zh`, which is the only user-facing string set that is translated.

### Is this legal to use?

The software is free to use and modify under SHITP-NL-1.0. What you serve with it is subject to the
law where you and your readers are, exactly as with any other server. Encrypting a hostname is not
itself unlawful in most jurisdictions, and this project makes no claim about your local rules.

### Can I sell domains or run a registry?

The licence forbids selling a name without handing over its key, and forbids presenting a derivative
as the official implementation. Running a directory that lists domains and their fingerprints is
fine; it is just a list, not an authority.

### Why does the viewer show an error page instead of a blank one?

Because the transport failed and pretending otherwise would hide the reason. The error page names the
domain it tried and the failure, which is the information you need to fix a deployment.
