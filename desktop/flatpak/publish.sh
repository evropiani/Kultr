#!/usr/bin/env bash
# Signs the repository build.mjs made and lays out what evropiani.com serves
# under /flatpak/: the repository, Kultr.flatpakref (installs Kultr and keeps
# it up to date) and its icon. With a fourth argument, also Kultr as one
# .flatpak file, which gets its updates from the same place.
#
#   publish.sh <repo> <out folder> <address of that folder> [<.flatpak file>]
#
# KULTR_FLATPAK_KEY          the signing key: `gpg --export-secret-keys`, base64
# KULTR_FLATPAK_FINGERPRINT  the fingerprint it must have. Every installed
#                            Kultr only takes updates signed with that key.
set -euo pipefail

SOURCE=$1
OUT=$2
ADDRESS=${3%/}
BUNDLE=${4:-}
ID=com.evropiani.Kultr
REF="app/$ID/x86_64/stable"
HERE=$(cd "$(dirname "$0")" && pwd)
VERSION=$(node -p "require('$HERE/../../package.json').version")

if [ -z "${KULTR_FLATPAK_KEY:-}" ]; then
  echo "::error::KULTR_FLATPAK_KEY is missing, so the Flatpak can't be signed."
  exit 1
fi
KEYS=$(mktemp -d)
trap 'gpgconf --homedir "$KEYS" --kill all || true; rm -rf "$KEYS"' EXIT
chmod 700 "$KEYS"
printf '%s' "$KULTR_FLATPAK_KEY" | base64 --decode | gpg --homedir "$KEYS" --batch --quiet --import
KEY=$(gpg --homedir "$KEYS" --batch --with-colons --list-secret-keys | awk -F: '$1 == "fpr" { print $10; exit }')
if [ "$KEY" != "$KULTR_FLATPAK_FINGERPRINT" ]; then
  echo "::error::KULTR_FLATPAK_KEY holds another key ($KEY) than the one installed copies of Kultr know ($KULTR_FLATPAK_FINGERPRINT)."
  exit 1
fi
gpg --homedir "$KEYS" --batch --export "$KEY" > "$KEYS/public.gpg"

mkdir -p "$OUT"
[ -d "$OUT/repo" ] || ostree init --mode=archive-z2 --repo="$OUT/repo"
flatpak build-commit-from --src-repo="$SOURCE" --no-update-summary \
  --gpg-homedir="$KEYS" --gpg-sign="$KEY" "$OUT/repo" "$REF"
flatpak build-update-repo --title=evropiani --default-branch=stable \
  --homepage=https://evropiani.com/ --icon="$ADDRESS/icon.png" \
  --prune --prune-depth=0 \
  --gpg-homedir="$KEYS" --gpg-sign="$KEY" "$OUT/repo"
cp "$HERE/../build/icon.png" "$OUT/icon.png"
cat > "$OUT/Kultr.flatpakref" <<REF_FILE
[Flatpak Ref]
Title=Kultr
Comment=Music player for Navidrome or your own files
Description=Kultr plays the music on your Navidrome server, or the music on your computer without any server. InjeKt mixes one song into the next like a DJ, stations play endless mixes from your library, and everything works offline. Questions or ideas? Write to @evropiani on Discord: https://discord.com/users/319246364246540288
Name=$ID
Branch=stable
Url=$ADDRESS/repo/
SuggestRemoteName=evropiani
Homepage=https://evropiani.com/Kultr/
Icon=$ADDRESS/icon.png
RuntimeRepo=https://dl.flathub.org/repo/flathub.flatpakrepo
IsRuntime=false
GPGKey=$(base64 --wrap=0 < "$KEYS/public.gpg")
REF_FILE
echo "$VERSION" > "$OUT/version.txt"

du -sh "$OUT"

if [ -n "$BUNDLE" ]; then
  # Packing it takes a minute or two.
  flatpak build-bundle --repo-url="$ADDRESS/repo/" \
    --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
    --gpg-keys="$KEYS/public.gpg" "$OUT/repo" "$BUNDLE" "$ID" stable
  du -sh "$BUNDLE"
fi
