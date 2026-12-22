#!/usr/bin/env python3
"""
Makes the demo server look lived in, for screenshots: scans the library,
then adds plays, favourites, ratings and two playlists as the "demo" user.
Called by server.sh; standard library only.

    python3 scripts/demo/seed.py http://127.0.0.1:4533
"""
import json
import random
import sys
import time
import urllib.parse
import urllib.request

BASE = sys.argv[1].rstrip("/")
AUTH = {"u": "demo", "p": "demo", "v": "1.16.1", "c": "kultr-demo", "f": "json"}


def call(method, **params):
    query = urllib.parse.urlencode({**AUTH, **params}, doseq=True)
    with urllib.request.urlopen(f"{BASE}/rest/{method}?{query}", timeout=60) as response:
        body = json.load(response)["subsonic-response"]
    if body.get("status") != "ok":
        raise SystemExit(f"{method}: {body.get('error')}")
    return body


def wait_for_scan():
    call("startScan", fullScan="true")
    for _ in range(300):
        status = call("getScanStatus")["scanStatus"]
        if not status.get("scanning") and status.get("count", 0) > 0:
            return status["count"]
        time.sleep(1)
    raise SystemExit("the scan did not finish")


def main():
    count = wait_for_scan()
    albums = call("getAlbumList2", type="alphabeticalByName", size=100)["albumList2"]["album"]
    songs = []
    for album in albums:
        songs += call("getAlbum", id=album["id"])["album"]["song"]
    by_title = {song["title"]: song for song in songs}
    print(f"{count} files, {len(albums)} albums, {len(songs)} songs")

    rng = random.Random(7)
    now = int(time.time() * 1000)
    # Plays over the last three weeks, some songs far more than others.
    favourites = ["Aurora", "Late Shift", "Sodium Lights", "Carrier", "Paper Suns", "Lighthouse"]
    for song in songs:
        plays = rng.randint(0, 4) + (9 if song["title"] in favourites else 0)
        for _ in range(plays):
            when = now - rng.randint(1, 21 * 24 * 3600) * 1000
            call("scrobble", id=song["id"], submission="true", time=when)
    # The last few, today, so "recently played" has them first.
    for i, title in enumerate(["Meridian", "Aurora", "Late Shift", "Quartz II"]):
        if title in by_title:
            call("scrobble", id=by_title[title]["id"], submission="true", time=now - (i + 1) * 600_000)

    for title in favourites:
        if title in by_title:
            call("star", id=by_title[title]["id"])
    for album in albums:
        if album["name"] in ("Northern Glass", "Open Hours", "Low Orbit"):
            call("star", albumId=album["id"])
    for song in songs:
        call("setRating", id=song["id"], rating=5 if song["title"] in favourites else rng.choice([0, 0, 3, 4]))

    def playlist(name, titles):
        ids = [by_title[t]["id"] for t in titles if t in by_title]
        call("createPlaylist", name=name, songId=ids)

    playlist("Late night", ["Midnight Transit", "Sodium Lights", "Aurora", "Neon Commute", "Small Hours", "Drift Ice", "Last Train"])
    playlist("Morning run", ["Carrier", "Late Shift", "Salt and Static", "Handshake", "Lighthouse", "Cascade", "Quartz II"])
    print("plays, favourites, ratings and playlists added")


if __name__ == "__main__":
    main()
