#!/bin/sh
# SHITP launcher.
#
# Serves every domain held in ~/.shitp on the port it was registered with,
# then starts the loopback viewer. Nothing leaves this machine.
#
#   ./start.sh              serve all domains and open the viewer
#   ./start.sh --no-open    same, but do not launch a browser

set -e
cd "$(dirname "$0")" || exit 1

NODE="$(command -v node 2>/dev/null)"
if [ -z "$NODE" ]; then
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node \
                   "$HOME/.workbuddy/binaries/node/current/bin/node"; do
    [ -x "$candidate" ] && NODE="$candidate" && break
  done
fi
if [ -z "$NODE" ]; then
  echo "node not found. install Node.js 18 or newer, then retry." >&2
  exit 127
fi

if [ ! -f "$HOME/.shitp/registry.json" ]; then
  echo "no domains yet. register one first:" >&2
  echo "" >&2
  echo "  node bin/shitp.js register myname.web --root ./my-site" >&2
  exit 1
fi

TAB="$(printf '\t')"
LIST="$("$NODE" -e "
const registry = require('./src/registry');
for (const d of registry.listDomains()) {
  const port = String(d.host || '').split(':').pop();
  console.log([d.name, port, d.root || ''].join('\t'));
}
")"

if [ -z "$LIST" ]; then
  echo "no domains in the registry." >&2
  exit 1
fi

rm -f /tmp/shitp-pids
cleanup() {
  if [ -f /tmp/shitp-pids ]; then
    for pid in $(cat /tmp/shitp-pids); do kill "$pid" 2>/dev/null || true; done
    rm -f /tmp/shitp-pids
  fi
}
trap cleanup EXIT INT TERM

echo ""
echo "  starting edges"
echo "$LIST" | while IFS="$TAB" read -r name port root; do
  [ -z "$name" ] && continue
  log="/tmp/shitp-edge-$port.log"
  "$NODE" bin/shitp.js serve "$name" --port "$port" --root "$root" >"$log" 2>&1 &
  pid=$!
  sleep 0.7
  if kill -0 "$pid" 2>/dev/null; then
    echo "  $port  shitp://$name"
    echo "$pid" >> /tmp/shitp-pids
  else
    echo "  $port  shitp://$name  FAILED, see $log" >&2
    tail -3 "$log" >&2 || true
  fi
done
echo ""

if [ "$1" = "--no-open" ]; then
  "$NODE" bin/shitp.js open shitp://www.shit.pub --no-open
else
  "$NODE" bin/shitp.js open shitp://www.shit.pub
fi
