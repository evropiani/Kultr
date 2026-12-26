#!/usr/bin/env bash
# Starts Navidrome on this machine with Kultr's demo library, for
# screenshots: user "demo", password "demo", with plays, favourites, ratings
# and playlists already there. Navidrome keeps running afterwards.
#
#   scripts/demo/server.sh <music folder made by library.py> [port]
#
# Used by the screenshot runs of Kultr (web and desktop), Kultr_iOS and
# Kultr_Android, which download this file from Kultr's main branch.
set -euo pipefail
MUSIC=$(cd "$1" && pwd)
PORT=${2:-4533}
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${RUNNER_TEMP:-/tmp}/navidrome
mkdir -p "$WORK/data"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) ARCH=linux_amd64 ;;
  Linux-aarch64) ARCH=linux_arm64 ;;
  Darwin-arm64) ARCH=darwin_arm64 ;;
  Darwin-x86_64) ARCH=darwin_amd64 ;;
  *) echo "No Navidrome build for $(uname -sm)" >&2; exit 1 ;;
esac
# Navidrome needs ffmpeg to send a song at a lower bitrate, which Kultr's
# InjeKt analysis asks for.
if ! command -v ffmpeg > /dev/null; then
  if command -v apt-get > /dev/null; then
    sudo apt-get update -qq > /dev/null && sudo apt-get install -y -qq ffmpeg > /dev/null
  elif [ "$ARCH" = darwin_amd64 ]; then
    # Homebrew has no ready-made one for Intel any more and would build it for half an hour.
    echo "No ffmpeg: Navidrome can't transcode." >&2
  elif command -v brew > /dev/null; then
    HOMEBREW_NO_AUTO_UPDATE=1 brew install --quiet ffmpeg > /dev/null || echo "No ffmpeg: Navidrome can't transcode." >&2
  fi
fi
AUTH=()
[ -n "${GH_TOKEN:-}" ] && AUTH=(-H "Authorization: Bearer $GH_TOKEN")
TAG=$(curl -fsSL --retry 3 "${AUTH[@]}" https://api.github.com/repos/navidrome/navidrome/releases/latest \
  | python3 -c 'import json, sys; print(json.load(sys.stdin)["tag_name"])')
echo "Navidrome $TAG ($ARCH)"
curl -fsSL --retry 3 -o "$WORK/navidrome.tar.gz" \
  "https://github.com/navidrome/navidrome/releases/download/$TAG/navidrome_${TAG#v}_${ARCH}.tar.gz"
tar -xzf "$WORK/navidrome.tar.gz" -C "$WORK"

cd "$WORK"
ND_MUSICFOLDER="$MUSIC" ND_DATAFOLDER="$WORK/data" ND_PORT="$PORT" ND_ADDRESS=0.0.0.0 \
  ND_LOGLEVEL=info ND_ENABLEINSIGHTSCOLLECTOR=false ND_SCANNER_SCHEDULE=0 \
  ND_ENABLEEXTERNALSERVICES=false ND_LASTFM_ENABLED=false ND_DEEZER_ENABLED=false \
  ND_LISTENBRAINZ_ENABLED=false ND_SPOTIFY_ID= ND_SPOTIFY_SECRET= \
  nohup ./navidrome > "$WORK/navidrome.log" 2>&1 &
for _ in $(seq 1 90); do
  curl -fs "http://127.0.0.1:$PORT/ping" > /dev/null && break
  sleep 1
done
curl -fsS "http://127.0.0.1:$PORT/ping" > /dev/null || { tail -50 "$WORK/navidrome.log"; exit 1; }
curl -fsS -X POST "http://127.0.0.1:$PORT/auth/createAdmin" \
  -H 'Content-Type: application/json' -d '{"username":"demo","password":"demo"}' > /dev/null
python3 "$HERE/seed.py" "http://127.0.0.1:$PORT"
echo "Navidrome is at http://127.0.0.1:$PORT (demo / demo)"
