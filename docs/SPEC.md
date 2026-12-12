# SHITP 1.0 — Protocol Specification

Status: reference, version 1.0
Authority: https://www.shit.pub
Implementation: `shitp-studio` (this repository)
License: SHITP-NL-1.0

---

## 1. Scope

SHITP is an application-layer transport whose entire purpose is to make the requested
hostname unreadable to anything that is not one of the two endpoints.

http has no encryption. https encrypts the payload but sends the hostname in the clear
inside the TLS ClientHello (`server_name`), so a router, an ISP, or a passive tap learns
which site you visited before a single byte of content moves. SHITP moves the hostname
inside the encrypted envelope. After the TCP handshake the stream is opaque: an observer
retains the source IP, the destination IP, the port, the byte count, and the timing.

There is no plaintext mode, no downgrade negotiation, and no configuration switch.

---

## 2. Names

    shitp://<domain>[:<port>][/<path>]
    shitp://<domain>@<ip>:<port>/<path>      (explicit endpoint, used for onboarding and tests)

`<domain>` is a name in the `.web` namespace:

* one or more labels, each matching `[a-z0-9]([a-z0-9-]*[a-z0-9])?`, 1–63 octets
* the final label MUST be `web`
* a domain with no `.web` suffix is normalised by appending `.web` (implicit suffix)
* `localhost`, `127.0.0.1`, `::1` and the reserved set are outside the namespace

Default port: **4437/tcp**.

---

## 3. Domain Keys

A Domain Key is 1024 bits (128 octets) of CSPRNG output.

Text encoding:

    SHITP1-<base32 of the 128 octets, lowercased alphabet, grouped in 7, joined by "-">

Base32 alphabet: `abcdefghijklmnopqrstuvwxyz234567`, no padding. Encoded length is 205
characters of body plus separators.

Derivation from the 1024-bit seed `S`:

    transport_seed = HKDF-SHA256(ikm = S, salt = "shitp/1.0/seed", info = "transport", L = 32)
    identity_seed  = HKDF-SHA256(ikm = S, salt = "shitp/1.0/seed", info = "identity",  L = 32)

    X25519 static private key  <- transport_seed
    Ed25519 identity private key <- identity_seed

`fingerprint = "shp1-" || base32(SHA-256(raw Ed25519 public key))[0..46]`

The fingerprint is the only public handle for a Domain. It is short enough to read aloud
and long enough (230 bits of the digest) to be treated as unique.

---

## 4. Handshake

Four messages. All integers big-endian. Every frame is prefixed with a 4-octet length.

    HS1  client -> edge    40 bytes, plaintext
    HS2  edge -> client   135 bytes, signed but unencrypted
    HS3  client -> edge    sealed route block
    HS4  edge -> client    sealed route decision

### 4.1 HS1 — hello

| offset | size | field |
|---|---|---|
| 0 | 6 | magic `SHITP1` |
| 6 | 1 | message type `0x01` |
| 7 | 1 | flags: bit0 = local mode |
| 8 | 32 | client ephemeral X25519 public key |

### 4.2 HS2 — accept

| offset | size | field |
|---|---|---|
| 0 | 6 | magic `SHITP1` |
| 6 | 1 | message type `0x02` |
| 7 | 32 | edge ephemeral X25519 public key |
| 39 | 32 | edge static X25519 public key (zero in local mode) |
| 71 | 64 | Ed25519 signature (zero in local mode) |

Signature input:

    "SHITP1" || client_ephemeral || edge_ephemeral || "shitp/1.0/transcript"

This proves the edge holds the Domain Key for the name it will be asked about. A client
that does not accept the signature MUST abort; there is no "proceed anyway" path.

### 4.3 Session keys

    shared = X25519(client_ephemeral_private, edge_ephemeral_public)
    salt   = client_ephemeral_public || edge_ephemeral_public
    k_c2s  = HKDF-SHA256(shared, salt, "shitp/1.0/c2s", 32)
    k_s2c  = HKDF-SHA256(shared, salt, "shitp/1.0/s2c", 32)

Ephemeral keys only. A captured session cannot be decrypted by the Domain Key later.

### 4.4 HS3 — route

Plaintext of the sealed block:

    {"v":"1.0","host":"<domain>","path":"/__shitp/route"}

Sealed with `k_c2s`, nonce counter 0. **This is the field that replaces SNI.** An observer
of HS1 and HS2 learns nothing about the destination name; the name exists only inside this
ciphertext.

### 4.5 HS4 — route decision

Sealed with `k_s2c`, nonce counter 0:

    {"v":"1.0","status":"ok"|"unknown-domain","domain":"<edge's domain>",
     "fingerprint":"<shp1-...>","local":true|false,"peer":"<remote address>"}

`ok` means the edge holds this Domain and will serve it. `unknown-domain` means the edge is
alive but does not hold the name — this is exactly how availability is probed (§7).

---

## 5. Record layer

After HS4 both sides use:

    record = ChaCha20-Poly1305(key = k, nonce = 0x00000000 || counter_be64, aad = none)

`counter` starts at 1 in each direction and increments per record. Each record is sent as a
4-octet length followed by ciphertext||tag. Implementations MUST reject a record whose tag
fails to verify and MUST terminate the session without further writes.

Request record plaintext is JSON:

    {"m":"GET","p":"/path","h":{"host":"<domain>","user-agent":"..."}}

Response record plaintext is JSON:

    {"s":200,"h":{"content-type":"text/html; charset=utf-8","content-length":"1234"},
     "b":"<base64 body>"}

Version 1.0 carries one request and one response per connection and allows bodies up to
16 MiB. Connection reuse, streaming bodies, and multiplexed streams are reserved for 1.1.

---

## 6. Identity and trust

There is no certificate authority. Trust is established in one of three ways:

1. **Ownership.** You generated the key, so you know the fingerprint. Publishing it
   out-of-band (a plain https page, a chat message, a QR code) is the strong path.
2. **Trust on first use.** The client records `{domain -> fingerprint}` in
   `~/.shitp/trust.json` and refuses any later session whose fingerprint differs. A
   mismatch is surfaced to the user, never auto-accepted.
3. **Reputation.** A client may pin a fingerprint it learned from a source it already
   trusts. This is policy, not protocol.

Consequence: the key is not revocable. If it leaks, the name is compromised until the
network stops answering for that fingerprint. This is stated plainly because it is the
honest cost of removing the CA from the design.

---

## 7. Availability

Registration is not a database insert; it is a claim plus a network fact.

    shitp check <domain>

1. ask the local registry — a local record means "taken by me"
2. open a handshake to every known edge and send that domain in HS3
3. if any edge answers `ok`, the name is taken: `抱歉，这个域名貌似已被注册。`
4. if no edge answers, the name is free: `是的，趁别人没注册前开始注册吧！`

Known edges come from `~/.shitp/peers.json`, the `SHITP_PEERS` environment variable, and
`127.0.0.1:4437`. The first `ok` wins. Two clients registering the same free name at the
same second both succeed locally; whichever Edge answers first owns the network fact. 1.0
has no arbitration. A gossip or DHT claim layer is a 1.1 concern.

---

## 8. Resolution

`.web` is not in the global DNS. Resolution is layered:

| layer | file | note |
|---|---|---|
| explicit | `shitp://name.web@1.2.3.4:4437` | always works, used for testing |
| local map | `~/.shitp/hosts.json` | `{"name.web": "1.2.3.4:4437"}` |
| S-DNS | `SHITP_RESOLVER=https://host/` | `GET /<domain>` returns `{"host":"1.2.3.4","port":4437}` |
| fallback | system resolver | only useful for names that also exist in DNS |

An S-DNS lookup reveals which IP you are about to contact. That is a real leak and it is
documented rather than hidden: SHITP protects the hostname inside the session, not the IP
you dial. A resolver served over SHITP itself (`shitp://dns.shitp.web`) removes this leak
and is the recommended 1.1 direction.

---

## 9. Local mode

`shitp://localhost:<port>` and `shitp://127.0.0.1:<port>` address a local edge:

* HS1 sets `flags.bit0 = 1`
* the edge answers with a zeroed static key and a zero signature, because a loopback
  session has no name to protect
* the edge accepts the connection only if the peer address is loopback
* the edge accepts only the host strings `localhost`, `127.0.0.1`, or empty
* `localhost.web` is refused at normalisation time and can never be registered

Local mode exists so a developer can publish a page before owning a public IP. It is not a
weaker SHITP: it is the same record layer, with identity replaced by the kernel's guarantee
that both ends are the same machine.

---

## 10. What an observer holds

| visible | hidden |
|---|---|
| source IP, destination IP | hostname |
| destination port (4437) | path |
| byte counts, record timing | headers |
| TCP/TLS fingerprint of the stream | body |
| that the stream is SHITP-shaped | whether two sessions hit the same site |

Traffic shape is not padded in 1.0. A passive observer can estimate page size. Padding and
fixed-size cells are planned for 1.1 and are the reason the record size limit exists.

---

## 11. Versioning

`HS1`/`HS2` carry the magic `SHITP1`. A future incompatible revision MUST change the magic
so that a 1.0 edge closes the connection instead of misparsing. The version string inside
HS3/HS4 (`"v"`) is informational and MUST be `1.0` for this revision.
