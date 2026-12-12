# Deploying a SHITP edge on a public server

This is the full path from "I have a VPS" to "shitp://myname.web answers strangers".
Everything here is copy-pasteable. Commands assume a Debian/Ubuntu host and a `root` or
`sudo` shell; the equivalent on any other Linux is a package install and a unit file.

Total work: about fifteen minutes, most of it waiting for `apt`.

---

## 0. What you actually need

| item | requirement | note |
|---|---|---|
| server | any box with a public IPv4 | VPS, bare metal, home link with port forwarding |
| OS | Linux, macOS, or Windows | Linux is the happy path |
| runtime | Node.js 18 or newer | the edge is a single Node process |
| port | one free TCP port, default 4437 | no `root` needed, it is above 1024 |
| name | one `.web` domain | minted by your own client, free |
| key | the 1024-bit Domain Key | pasted once, then forget it |

No TLS certificate. No DNS zone. No CA. No ACME client. That is the point of the design,
not an omission.

---

## 1. Install the client on your own machine

You need two machines in the normal case: the one you type on, and the one that will serve.

On the machine you type on:

```bash
curl -fsSL https://www.shit.pub/install.sh | sh
shitp doctor
```

`shitp doctor` should print five `PASS` lines. If `chacha20-poly1305` fails, your Node build
is missing a cipher and the edge will refuse to start — install Node from nodejs.org rather
than the distribution package.

---

## 2. Claim the name, locally

```bash
shitp check myname.web
```

Two possible answers, and only two:

```
是的，趁别人没注册前开始注册吧！
```

or

```
抱歉，这个域名貌似已被注册。
```

If it is free, take it:

```bash
shitp register myname.web --root ./site --host 1.2.3.4:4437
```

The command prints:

```
  domain       shitp://myname.web
  fingerprint  shp1-ibwo6fks335uvhn2c3rrthh5i6belctygqurrvwyt4myud
  key          1024-bit

  SHITP1-t7hio6z-...
```

Write the whole `SHITP1-...` string down. It is the domain. Losing it loses the name; there
is no recovery desk. The fingerprint goes into a chat message, a README, or an ordinary
https page so that first-time visitors can verify you out of band.

---

## 3. Install the edge on the server

```bash
# on the server
curl -fsSL https://www.shit.pub/install.sh | sh

# or, from this repository
git clone https://github.com/creaddinscart/shitp-studio /opt/shitp
cd /opt/shitp && npm install -g .
```

Put the document root somewhere boring:

```bash
mkdir -p /var/www/myname
cp -r /path/to/your/site/* /var/www/myname/
chown -R www-data:www-data /var/www/myname
chmod -R 755 /var/www/myname
```

---

## 4. Bind the key to the server

```bash
shitp bind myname.web
```

It will ask for the key:

```
把客户端生成的 1024 位域名密钥粘贴到这里，回车确认：
  key> SHITP1-t7hio6z-...
```

It prints the fingerprint it derived. **Compare it with the one your client printed.** If
the two strings differ by even one character, the key was mistyped and the server will
answer for a name nobody else can verify:

```
  bound. 该服务器现在持有 myname.web 的私钥
  fingerprint shp1-ibwo6fks335uvhn2c3rrthh5i6belctygqurrvwyt4myud
```

Then do a foreground run before you touch systemd:

```bash
shitp serve myname.web --root /var/www/myname --port 4437 --host 0.0.0.0
```

```
  EDGE UP  shitp://myname.web  on 0.0.0.0:4437
  fingerprint shp1-ibwo6fks...
  document root /var/www/myname
```

Leave it running and test from another machine (section 7). `Ctrl-C` when it works.

---

## 5. Run it as a service

Create `/etc/systemd/system/shitpd.service`:

```ini
[Unit]
Description=SHITP edge for myname.web
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/var/www/myname
Environment=SHITP_HOME=/var/lib/shitp
ExecStart=/usr/local/bin/shitp serve myname.web --root /var/www/myname --port 4437 --host 0.0.0.0
Restart=always
RestartSec=3
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/shitp /var/www/myname

[Install]
WantedBy=multi-user.target
```

The registry lives in `SHITP_HOME`. Point it at `/var/lib/shitp`, not at the service user's
home, or `ProtectHome=true` will hide the key:

```bash
sudo mkdir -p /var/lib/shitp
sudo chown www-data:www-data /var/lib/shitp
sudo -u www-data SHITP_HOME=/var/lib/shitp shitp bind myname.web   # paste the key again

sudo systemctl daemon-reload
sudo systemctl enable --now shitpd
sudo systemctl status shitpd --no-pager
sudo journalctl -u shitpd -f
```

A healthy log is either empty or a line per request:

```
  GET /
  GET /style.css
```

---

## 6. Open the port

```bash
# ufw
sudo ufw allow 4437/tcp

# nftables
sudo nft add rule inet filter input tcp dport 4437 accept

# firewalld
sudo firewall-cmd --permanent --add-port=4437/tcp && sudo firewall-cmd --reload
```

On a cloud VPS you **also** have a provider-side firewall (security group, network ACL).
Opening the OS firewall and forgetting the console is the single most common reason an edge
appears dead. Test with a plain TCP connect before blaming SHITP:

```bash
nc -vz 1.2.3.4 4437
```

`open` means the port is reachable. `Connection refused` means nothing is listening.
`timed out` means a firewall is dropping silently.

---

## 7. Verify from a different machine

On any other machine with the client installed:

```bash
# 1. is the edge alive and holding the name?
shitp check myname.web
#    抱歉，这个域名貌似已被注册。      <- good, it answered

# 2. fetch without any resolution layer at all
shitp fetch shitp://myname.web@1.2.3.4:4437/

# 3. fetch by name, with an explicit host map
echo '{"myname.web":"1.2.3.4:4437"}' > ~/.shitp/hosts.json
shitp fetch shitp://myname.web/

# 4. render it
shitp open shitp://myname.web
```

`shitp fetch` prints the status, content type, the fingerprint the edge proved, and the
decoded body. If the fingerprint is not the one you wrote down, the machine answering is not
yours. Stop and investigate; do not "just accept it".

---

## 8. More than one domain on one server

Because the hostname is sealed, a middlebox cannot route by name. Two domains therefore need
two listeners:

```bash
shitp serve shop.web     --root /var/www/shop     --port 4437 --host 0.0.0.0
shitp serve docs.web     --root /var/www/docs     --port 4438 --host 0.0.0.0
shitp serve studio.web   --root /var/www/studio   --port 4439 --host 0.0.0.0
```

Client-side mapping does the rest:

```json
{
  "shop.web":   "1.2.3.4:4437",
  "docs.web":   "1.2.3.4:4438",
  "studio.web": "1.2.3.4:4439"
}
```

One systemd unit per domain (`shitpd@.service` with a template, if you prefer), one
security-group rule per port. Port multiplexing arrives with 1.1.

---

## 9. Home connection instead of a VPS

Same procedure, three extra facts:

1. Forward TCP 4437 on the router to the internal IP of the serving machine, and give that
   machine a static lease so the rule survives a reboot.
2. Residential addresses change. A dynamic DNS record (any provider, over https) is the
   usual fix; put that hostname in `hosts.json` or in `SHITP_RESOLVER` and the client will
   re-resolve it each time.
3. Some consumer routers proxy or rewrite unfamiliar ports. If `nc -vz` succeeds from
   outside but the handshake dies, test with the machine temporarily in the DMZ to isolate
   the router.

---

## 10. Upgrades

```bash
cd /opt/shitp && git pull && npm install -g . \
  && sudo systemctl restart shitpd
```

The Domain Key never changes across an upgrade, so the fingerprint stays stable and clients
that pinned you keep working. That is the entire upgrade story.

---

## 11. Troubleshooting

| symptom | cause | fix |
|---|---|---|
| client says `connect timeout` | port filtered | open firewall on OS *and* in the cloud console |
| `connection closed by peer` on every request | the key on the server does not match the name, so the edge refuses the route | re-run `shitp bind`, compare fingerprints |
| `domain not served here` | the edge is alive but holds a different name | `shitp list` on the server |
| works with `name@1.2.3.4:4437`, fails by name | resolution, not transport | fill `~/.shitp/hosts.json` or set `SHITP_RESOLVER` |
| fingerprint mismatch warning | someone else answered, or you rebuilt the registry from a different key | verify out of band, then delete the stale entry from `~/.shitp/trust.json` |
| 404 on every page | wrong `--root` | the root must contain `index.html`; check `systemctl show shitpd -p WorkingDirectory` |
| service exits instantly | `ProtectHome=true` hiding `SHITP_HOME` | move `SHITP_HOME` to `/var/lib/shitp` |
| `EADDRINUSE` | two edges on one port | one port per domain (§8) |

---

## 12. Checklist before you announce the name

- [ ] `shitp check myname.web` returns "already registered" from a machine that is not the server
- [ ] the fingerprint printed by `shitp fetch` matches the one your client generated
- [ ] `systemctl is-enabled shitpd` says `enabled`
- [ ] the port is open in the OS firewall **and** the provider console
- [ ] the document root has an `index.html` and no `..` escapes
- [ ] you have the `SHITP1-...` key stored somewhere that is not this server
- [ ] you have told at least one person the fingerprint over a channel that is not SHITP
