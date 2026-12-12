#!/bin/sh
set -eu

SRC="${SHITP_SRC:-https://github.com/creaddinscart/shitp-studio}"
DEST="${SHITP_DEST:-$HOME/.shitp-src}"

say() { printf '  %s\n' "$1"; }

say "SHITP STUDIO 1.0 installer"

if ! command -v node >/dev/null 2>&1; then
  say "node is not installed. install Node.js 18 or newer, then re-run."
  exit 1
fi

node -e 'const v=process.versions.node.split(".").map(Number);if(v[0]<18){console.error("  node 18+ required, found "+process.versions.node);process.exit(1)}' \
  || exit 1

say "node $(node -v) ok"

if ! command -v git >/dev/null 2>&1; then
  say "git is not installed. install git, then re-run."
  exit 1
fi

if [ -d "$DEST/.git" ]; then
  say "updating $DEST"
  git -C "$DEST" pull --ff-only >/dev/null 2>&1 || say "update skipped, keeping the local copy"
else
  say "cloning into $DEST"
  git clone --depth 1 "$SRC" "$DEST"
fi

cd "$DEST"
say "linking the shitp command"
npm install -g . --silent

say "self check"
shitp doctor

printf '\n  done. next:\n'
printf '    shitp check myname.web\n'
printf '    shitp register myname.web --root ./site\n\n'
