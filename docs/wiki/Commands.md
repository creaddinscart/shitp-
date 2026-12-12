# Commands

`shitp <command> [arguments] [--flags]`

Every command also runs as `node bin/shitp.js <command>` if nothing is installed globally.

## Domains

### `shitp check <name.web>`

Probes the known edges for a name. Prints one of two answers:

```
Sorry, this domain appears to be already registered.
Yes - register it before somebody else does.
```

The answer is not a lookup in a database. The client really connects to each edge and asks whether
anyone serves that name, which is the only authority this namespace has.

`check` accepts `hello` as well as `hello.web` and appends the suffix. It also accepts a full
`shitp://hello.web/path` and reduces it to the name.

### `shitp register <name.web> [--root DIR] [--host IP:PORT] [--title TEXT]`

Generates a 1024-bit domain key, stores it in `~/.shitp`, records the document root, assigns a port,
and prints the encoded key once.

- Without `--root`, the root is `./site`.
- The directory is created if missing, and a starter `index.html` is written if there is none.
- Without `--host`, the first free port starting at 4437 is used, skipping ports other domains hold.
- The key is printed once and is not shown again by `register`. Use `shitp key` later if you need it.

If the availability probe reports the name as taken, registration stops.

### `shitp list`

Every domain held on this machine, with its host, its document root and its fingerprint.

### `shitp key <name.web>`

Prints the stored key and fingerprint. The key is what you paste on another machine to make it the
host of the same domain.

### `shitp bind <name.web>`

Reads a key from stdin, derives the identity locally, and makes this machine the host of that
domain. The key never leaves the machine — only the public key is sent during a handshake.

```bash
shitp bind hello.web
# paste the SHITP1-... line, press Enter
```

### `shitp drop <name.web>`

Removes the domain from the local registry. This does not delete the key from backups you made, and
it does not stop a running edge. It only forgets it here.

## Publishing

### `shitp serve <name.web> [--root DIR] [--port N] [--host ADDR]`

Runs an edge: listens on the port, proves the identity on every handshake, and serves files from the
document root.

```
  EDGE UP  shitp://hello.web  on 0.0.0.0:4437
  fingerprint shp1-4g4a4pms...
  document root /Users/you/Desktop/hello
```

- `--port` defaults to the port recorded at registration.
- `--host` defaults to `0.0.0.0`, so a public machine is reachable once the firewall allows it.
- One edge serves exactly one domain, because the hostname is encrypted and there is nothing to
  route on.

### `shitp serve --local --port N [--root DIR]`

A loopback-only edge, for development. It refuses any connection that did not arrive on loopback,
and refuses sessions that were not marked local by the client. No domain, no key, no registration.

## Reading

### `shitp open [shitp://]<target> [--port N] [--no-open]`

Starts the viewer on `127.0.0.1` and renders the target in it.

- If a viewer is already running from this session, it is reused and the same token is printed.
- If the requested port is busy, the next free port is used and a note is printed.
- `--no-open` skips launching a browser and only prints the URL.

The viewer is a loopback-only, token-locked window. The URL it prints contains the session token
and is the only way in; requests without it receive `401`.

### `shitp fetch <shitp://url>`

Performs the full handshake, fetches one page, and writes the decoded body to stdout. Useful for
scripting, for verifying a deployment, and for seeing the fingerprint of a domain you are about to
trust.

```
  200  text/html; charset=utf-8  via 127.0.0.1:4438
  shp1-dj2nxycnxyhkuk75pw4bmxa7xajwyqzh6wb2riv3ouw7v6
```

## Tools

### `shitp peers [add <ip:port>]`

Lists the edges used for availability probing, or adds one.

```bash
shitp peers add 203.0.113.10:4437
```

The probe is only as good as this list: a name is reported free when none of the listed edges
answers for it. An empty or stale list gives false "free" answers.

### `shitp doctor`

Self-check. Node version, keystore path, cipher availability, keystore permissions, and peers.

## Environment

| Variable | Effect |
|---|---|
| `SHITP_HOME` | Keystore directory, default `~/.shitp`. Useful for testing with a throwaway state. |
| `SHITP_LANG=zh` | Chinese wording for the two availability answers. Everything else is English. |
| `SHITP_PEERS` | Comma-separated edges to add to the probe list for this run only. |
| `SHITP_ROOT` | Used by the `shitp` launcher script to locate the project. |

## Exit codes

| Code | Meaning |
|---|---|
| 0 | success |
| 1 | the operation was refused, for example a taken domain or a missing document root |
| 127 | the runtime was not found |
