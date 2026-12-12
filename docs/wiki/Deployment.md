# Deployment

Publishing a domain means running one edge on one machine with a reachable address. The full
procedure with systemd units and a troubleshooting table is in `docs/DEPLOY.md`; this page is the
sequence and the reasoning.

## Before you start

You need:

- a machine with a public IPv4 or IPv6 address, or a forwarded port
- root or sudo on it, to open the port and install a service
- the domain key, generated **on your own computer**, not on the server

The key is the domain. Generate it somewhere you control, copy it twice, and only then move it.

## 1. Register on your own machine

```bash
shitp register hello.web --root ~/Desktop/hello
```

Copy the `SHITP1-...` line. Keep one copy off the server — a password manager entry, a printed note,
anything that survives the server.

## 2. Install on the server

```bash
git clone https://github.com/creaddinscart/shitp-studio
cd shitp-studio
node bin/shitp.js doctor
```

Node 18 or newer, nothing else. `doctor` must print five PASS lines before you continue.

## 3. Bind the key

```bash
node bin/shitp.js bind hello.web
```

Paste the key at the prompt. The identity is derived locally; only the public half is ever sent
during a handshake.

## 4. Put the files there

```bash
sudo mkdir -p /var/www/hello
sudo chown -R "$USER" /var/www/hello
# copy your site into /var/www/hello, index.html at the top level
```

## 5. Start the edge

```bash
node bin/shitp.js serve hello.web --root /var/www/hello --port 4437 --host 0.0.0.0
```

```
  EDGE UP  shitp://hello.web  on 0.0.0.0:4437
  fingerprint shp1-4g4a4pms...
  document root /var/www/hello
```

Run it manually once. If it starts and prints a fingerprint, the rest is bookkeeping.

## 6. Open the port in two places

Cloud providers have a security group in front of the machine, and the machine has its own firewall.
Both must allow the port. This is the single most common reason a correct deployment looks dead.

```bash
# on the machine
sudo ufw allow 4437/tcp

# in the provider console
# add an inbound rule: TCP 4437 from 0.0.0.0/0
```

## 7. Verify from another network

Not from the server itself. From your laptop, or from a phone on mobile data:

```bash
shitp fetch shitp://hello.web@203.0.113.10:4437/
```

```
  200  text/html; charset=utf-8  via 203.0.113.10:4437
  shp1-4g4a4pms47hgfe4jmpjm7pxlyfeyr4hk76uqbuc7ycl6oo
```

If the fingerprint matches what `shitp key hello.web` prints locally, the deployment is correct and
the key was transferred intact. If it differs, you bound a different key.

## 8. Keep it running

`docs/DEPLOY.md` has the systemd unit. The important lines:

```ini
[Service]
ExecStart=/usr/bin/node /opt/shitp-studio/bin/shitp.js serve hello.web --root /var/www/hello --port 4437
Environment=SHITP_HOME=/var/lib/shitp
User=shitp
Restart=always
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/shitp
```

Note `SHITP_HOME`. The keystore must be readable by the service user, and `ProtectHome=true` will
break it by hiding `/root` and `/home`. That failure looks like "the domain is not registered" after
a restart, which is why the path is explicit here.

## Behind nginx

nginx can sit in front of an edge only at layer 4. Because the hostname is encrypted, there is no
server name to route on, so `stream {}` forwarding is the only correct integration, and it must be
one port per domain.

```nginx
stream {
    upstream shitp_hello {
        server 127.0.0.1:4437;
    }
    server {
        listen 4437;
        proxy_pass shitp_hello;
        proxy_timeout 30s;
    }
}
```

`docs/NGINX.md` covers three topologies, including sharing a machine with an https site, and explains
why SNI-based routing cannot work here.

## Multiple domains on one machine

One edge per domain, one port per edge. A domain whose port is already taken is assigned the next
free one at registration:

```
  4437  shitp://demo.web
  4438  shitp://www.shit.pub
  4439  shitp://hello.web
```

`./start.sh` starts every registered domain on its assigned port and is a reasonable thing to run
under a supervisor until port multiplexing exists.

## Home connections

A home connection usually has no static address and blocks inbound ports. Options, in order of
honesty:

1. a cheap VPS, which is the intended deployment
2. an IPv6 address if your provider gives you one and does not filter inbound
3. a tunnel to a VPS — this works, but the tunnel operator can observe the addresses involved, which
   is exactly the metadata SHITP removes, so it partially defeats the point

## Checklist for a dead deployment

| Symptom | First thing to check |
|---|---|
| `fetch` times out | port open in both the firewall and the provider console |
| connection refused | edge not running, or bound to `127.0.0.1` instead of `0.0.0.0` |
| unknown-domain | `bind` used a different key than the one `fetch` expects |
| fingerprint mismatch | you are reaching a different edge, or the key was regenerated |
| works locally, not remotely | you verified from the server itself; verify from outside |
| dead after reboot | `SHITP_HOME` not set in the unit, or `ProtectHome` hiding the keystore |
