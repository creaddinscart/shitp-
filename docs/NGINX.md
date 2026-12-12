# Running SHITP next to nginx

This document is about the intersection of two systems that do not speak the same language.
Read the first section before copying any config: it decides whether the rest of this file is
even necessary for you.

---

## 1. The one thing nginx cannot do

`nginx` terminates HTTP. `nginx --with-stream` proxies raw TCP. Neither can route a SHITP
session by hostname, and this is not a limitation that a module fixes — it is the design.

In https, nginx reads `server_name` from the TLS ClientHello and picks a virtual host. In
SHITP there is no `server_name` to read: the name lives inside HS3, which is encrypted under
a key derived from an ephemeral X25519 exchange between the client and the edge. A middlebox
sees a length-prefixed binary stream and nothing else.

Practical consequence:

* **one SHITP domain = one listening port.** No `server_name` blocks, no SNI fan-out.
* nginx **can** sit in front of an edge as a dumb TCP forwarder, and that is genuinely useful
  (port 443, IP allowlists, DDoS scrubbing, connection accounting).
* nginx **can** serve ordinary https for the same project on 80/443 while the edge owns 4437.

---

## 2. Three topologies, pick one

| # | layout | nginx role | when |
|---|---|---|---|
| A | edge on 4437, nginx on 80/443 | none — they never meet | simplest, recommended |
| B | nginx `stream` on 443 → edge on 127.0.0.1:4437 | TCP forwarder | you want everything on 443 |
| C | nginx `stream` on 8443 → edge on 4437 | TCP forwarder on a second port | 443 is taken by https of the same project |

Topology A needs no nginx configuration at all. The two daemons bind different ports and
cannot conflict. If you are deploying a static site over both https and SHITP, this is the
setup you want, because the document root can be literally the same directory.

---

## 3. Topology A — side by side (recommended)

```bash
# nginx serves https on 443, edge serves SHITP on 4437
shitp serve myname.web --root /var/www/myname --port 4437 --host 0.0.0.0
```

`/etc/nginx/sites-available/myname` for the ordinary web:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name myname.example;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name myname.example;

    ssl_certificate     /etc/letsencrypt/live/myname.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/myname.example/privkey.pem;
    ssl_protocols       TLSv1.3;
    ssl_ciphers         TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256;

    root /var/www/myname;
    index index.html;

    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy no-referrer always;

    location / {
        try_files $uri $uri/ =404;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Both endpoints now serve the same files. `https://myname.example/` and
`shitp://myname.web/` return the same document over two different transports, which is
exactly the right way to reassure a visitor that the SHITP name is really yours: the https
page publishes the fingerprint, the SHITP page proves it.

---

## 4. Topology B — nginx as a TCP forwarder on 443

Useful when a client is behind a network that only permits 443.

`/etc/nginx/nginx.conf` (stream block is a sibling of `http`, not inside it):

```nginx
stream {
    log_format shitp '$remote_addr:$remote_port -> $server_addr:$server_port '
                     'sent=$bytes_sent recv=$bytes_received time=$session_time';
    access_log /var/log/nginx/shitp-access.log shitp;

    upstream shitp_edge {
        server 127.0.0.1:4437;
    }

    server {
        listen 443;
        listen [::]:443;
        proxy_pass shitp_edge;
        proxy_connect_timeout 5s;
        proxy_timeout 300s;
        proxy_buffer_size 16k;
    }
}
```

Rules that matter here:

* `proxy_timeout` must exceed the longest a client may hold a session. A SHITP session is
  short-lived (one request, one response in 1.0), so 300s is generous.
* `proxy_buffer_size` must be at least the largest single frame you expect. 16k covers the
  handshake comfortably; the record layer is length-prefixed and streamed, so large bodies
  do not need a large buffer.
* **Do not** put `proxy_protocol` or any text-based inspection in the path. It is binary.

Verify from outside:

```bash
nc -vz 1.2.3.4 443
shitp fetch shitp://myname.web@1.2.3.4:443/
```

If `nc` opens but the fetch dies mid-handshake, nginx is buffering or timing out; raise
`proxy_timeout` and confirm `proxy_buffer_size`.

---

## 5. Topology C — https on 443, SHITP on 8443

`/etc/nginx/nginx.conf`:

```nginx
stream {
    upstream shitp_edge { server 127.0.0.1:4437; }

    server {
        listen 8443;
        listen [::]:8443;
        proxy_pass shitp_edge;
        proxy_timeout 300s;
        proxy_buffer_size 16k;
    }
}
```

`/etc/nginx/sites-available/myname` stays as in §3 but `ssl_protocols TLSv1.3;` only, since
you are publishing a modern endpoint anyway.

Clients then reach you at `shitp://myname.web@1.2.3.4:8443/`, or permanently through the
`hosts.json` mapping:

```json
{ "myname.web": "1.2.3.4:8443" }
```

---

## 6. Multiple domains behind nginx

Because there is no SNI to read, `map $ssl_preread_server_name` is useless for SHITP. One
listener per domain, chained:

```nginx
stream {
    upstream shop_edge   { server 127.0.0.1:4437; }
    upstream docs_edge   { server 127.0.0.1:4438; }
    upstream studio_edge { server 127.0.0.1:4439; }

    server { listen 9443; proxy_pass shop_edge;   proxy_timeout 300s; }
    server { listen 9444; proxy_pass docs_edge;   proxy_timeout 300s; }
    server { listen 9445; proxy_pass studio_edge; proxy_timeout 300s; }
}
```

Yes, this is a port per domain. It is the visible cost of hiding the name, and 1.1 is where
multiplexing lands.

---

## 7. Should nginx serve the files instead of the edge?

You can point both at `/var/www/myname`. Differences that actually matter:

| | SHITP edge | nginx |
|---|---|---|
| static files | yes, `--root`, MIME map, `index.html`, 404 page | yes, far more features |
| ranges / ETag / gzip | no (1.0) | yes |
| hostname hidden | yes | no |
| certificate needed | no | yes |
| per-request log | `journalctl -u shitpd` | access log with formats |

Recommendation: let the edge serve SHITP, let nginx serve https, share the directory, and
keep the edge's feature set small on purpose. If you need ranges over SHITP today, front the
edge with a small proxy — it is a 1.1 item, not a 1.0 promise.

---

## 8. Logging and observability

nginx sees nothing but byte counts. That is the honest limit of a forwarder:

```
10.0.0.14:51122 -> 127.0.0.1:4437 sent=4812 recv=118374 time=0.412
```

The edge is where the name is known. Its `journalctl` shows `GET /path` per request, and that
log is the only place a hostname appears in cleartext — treat it as a privacy surface and
set retention deliberately.

---

## 9. Firewall summary for topology B

```bash
sudo ufw allow 443/tcp     # nginx stream -> edge
sudo ufw allow 80/tcp      # http -> https redirect
sudo ufw deny 4437/tcp     # edge is loopback-only now
```

And in the edge unit, bind loopback so nothing can bypass nginx:

```ini
ExecStart=/usr/local/bin/shitp serve myname.web --root /var/www/myname --port 4437 --host 127.0.0.1
```

---

## 10. Failure modes

| symptom | cause |
|---|---|
| `502` in nginx error log with `upstream prematurely closed` | edge refused the route: key/name mismatch on the server |
| handshake hangs then drops | `proxy_buffer_size` too small for the 135-byte accept frame plus padding, or `proxy_timeout` too short |
| `connect() failed (111: Connection refused)` | edge not running, or bound to `127.0.0.1` while nginx runs in another network namespace (container) |
| clients work on 4437 but not 443 | a second `server` block in the `http` context already owns 443 |
| `duplicate listen` on reload | stream and http cannot share a port; move one |
