#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
node_path="$(command -v node || true)"
if [ -z "$node_path" ] || ! "$node_path" -e 'process.exit(+process.versions.node.split(".")[0] < 24)'; then
  echo "Install Node.js 24+ and put it on PATH." >&2
  exit 1
fi

label=io.github.martwypoeta.music-rpc
domain="gui/$(id -u)"
folder="$HOME/Library/LaunchAgents"
agent="$folder/$label.plist"
mkdir -p "$folder"
tmp="$(mktemp "$folder/.music-rpc.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
cp "scripts/$label.plist" "$tmp"
/usr/bin/plutil -replace ProgramArguments.0 -string "$node_path" "$tmp"
/usr/bin/plutil -replace ProgramArguments.1 -string "$PWD/music-rpc.ts" "$tmp"
/usr/bin/plutil -replace WorkingDirectory -string "$PWD" "$tmp"
/usr/bin/plutil -replace StandardErrorPath -string "$PWD/music-rpc.log" "$tmp"
/usr/bin/plutil -lint "$tmp"
if /bin/launchctl print "$domain/$label" >/dev/null 2>&1; then
  /bin/launchctl bootout "$domain/$label"
fi
mv "$tmp" "$agent"
/bin/launchctl bootstrap "$domain" "$agent"
