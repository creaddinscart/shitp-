# Getting started

## Requirements

Node.js 18 or newer. Nothing else. No dependencies, no build step.

```bash
git clone https://github.com/creaddinscart/shitp-studio
cd shitp-studio
node bin/shitp.js doctor
```

`doctor` checks five things and prints a PASS for each: the node version, the keystore, the
availability of ChaCha20-Poly1305, the availability of X25519 and Ed25519, and whether the registry
is writable.

```
  PASS  node                  v22.23.4
  PASS  shitp home            /Users/you/.shitp
  PASS  chacha20-poly1305     available
  PASS  x25519 / ed25519      available
  PASS  registry writable     yes
```

Every command below works as `node bin/shitp.js <command>` without installing anything. If you want
the short form, run `npm install -g .` once and the `shitp` command appears.

## Your first domain

```bash
shitp check hello.web
```

This asks the known edges whether anybody already serves that name. Two answers are possible, and
they are deliberately literal:

```
Sorry, this domain appears to be already registered.
```

or

```
Yes - register it before somebody else does.
```

If it is free, take it:

```bash
shitp register hello.web --root ~/Desktop/hello
```

Four things happen, all on your machine:

1. a 1024-bit domain key is generated and stored in `~/.shitp`
2. the directory `~/Desktop/hello` is created if it does not exist
3. a starter `index.html` is written into it, so the site is never empty
4. a free port is assigned, starting at 4437 and skipping ports other domains already hold

The command prints the encoded key once. **Copy it somewhere that is not this machine.** It is the
domain. If you lose it, the domain cannot be moved or signed again — there is no recovery, because
there is no authority holding a copy.

```
  domain       shitp://hello.web
  fingerprint  shp1-4g4a4pms...
  key          1024-bit. this string is the domain itself.

  SHITP1-5zmxcnb-cd446op-...
```

## Serve it

```bash
shitp serve hello.web
```

```
  EDGE UP  shitp://hello.web  on 0.0.0.0:4437
  fingerprint shp1-4g4a4pms...
  document root /Users/you/Desktop/hello
```

Leave that terminal open — it is the server. Edit `index.html` in another window and reload to see
changes; there is no build or deploy step.

## Look at it

In a second terminal:

```bash
shitp open shitp://hello.web
```

```
  VIEWER UP  http://127.0.0.1:7677
  target   shitp://hello.web
  token    ckk4zko5...   loopback only, token locked

  http://127.0.0.1:7677/?t=ckk4zko5...&url=shitp%3A%2F%2Fhello.web
```

The last line is a normal http URL, so it belongs in a browser address bar, not in a terminal. The
viewer decodes the page and renders it. Paste that URL unquoted into a shell and zsh will try to
glob the `?` and `&` — always quote it if you must.

Run `shitp open` again with a different domain and it reuses the same window:

```bash
shitp open shitp://www.shit.pub
```

```
  VIEWER ALREADY UP  http://127.0.0.1:7677
```

## Serve everything at once

The repository ships `start.sh`, which reads the registry and starts one edge per domain on its
assigned port, then opens the viewer:

```bash
./start.sh
```

Ctrl-C stops all of them.

## Read a page without a browser

```bash
shitp fetch shitp://www.shit.pub/
```

```
  200  text/html; charset=utf-8  via 127.0.0.1:4438
  shp1-dj2nxycnxyhkuk75pw4bmxa7xajwyqzh6wb2riv3ouw7v6

<!DOCTYPE html>
...
```

This is the fastest way to check that a domain is being served correctly, and the only way to see
the protocol working on a machine without a GUI.

## Local mode

`shitp://localhost:PORT` renders a directory on this machine without registering anything:

```bash
shitp serve --local --port 4444 --root ~/somedir
shitp open shitp://localhost:4444
```

A local edge binds to loopback only, drops any connection that did not arrive on loopback, and
requires the client to mark the session as local in HS1. Other machines on the same network cannot
use it, even if the port is reachable.

`localhost`, `127.0.0.1` and the reserved labels are part of this local namespace and can never be
registered as `.web` domains.

## Next

- [Commands](Commands) for every flag.
- [Deployment](Deployment) to serve a domain from a public address.
