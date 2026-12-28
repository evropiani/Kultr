# Library sync

Kultr keeps a full copy of your library's *metadata* in the browser. Not the
audio — the names, the relationships, the play counts. That is what makes
browsing a 100,000-track library feel instant, and what lets the app stay
usable when the server is asleep or you are on a train.

---

## The two buttons

**Sync everything** — reads the artist index, the album index, and then every
album's track list. Exhaustive, and the only one that catches a track whose
tags changed without the album changing. Run it once at the start, and
occasionally after a big reorganisation.

**Check for updates** — reads the artist and album indexes, compares them
against what it already has, and only fetches track lists for albums that are
new or whose `songCount`, `changed` or `duration` moved. Albums that vanished
from the server are removed locally. This is the one you use day to day; on a
large library it is usually a handful of requests.

Both also refresh playlists and genres, which are cheap.

---

## What it costs your server

The album index is paged 500 at a time. Track lists are one request per album,
six at a time.

| Library | Full sync | Check with nothing new |
|---|---|---|
| 500 albums | ~501 requests | ~2 requests |
| 5,000 albums | ~5,010 requests | ~11 requests |
| 20,000 albums | ~20,040 requests | ~41 requests |

A full sync of a few thousand albums takes a minute or two against a local
server. It is bounded, cancellable, and you can keep listening while it runs.

If a few albums fail, the sync finishes anyway and tells you how many — it does
not abandon everything because one album is broken.

---

## Automatic checking

**Sync → Automatic syncing**

- **Check on startup** — an incremental check a few seconds after connecting.
  If nothing has ever been synced it runs a full sync instead.
- **Repeat check** — every 60 minutes by default. Set it to 0 to stop.
- **Include playlist contents** — fetches each playlist's track list. Turn it
  off if you have hundreds of playlists and do not need them available offline.

There is also a cheap probe that asks the server for its newest album and
compares track counts. When it notices a difference it shows a "your server has
changed" note with an **Update now** button, rather than re-reading the index
on a timer.

---

## Navidrome scans, Kultr syncs

Two different things, and mixing them up is the usual cause of "my new album is
not showing".

```
your files  ──Navidrome scan──▶  Navidrome's database  ──Kultr sync──▶  your browser
```

Navidrome finds new files on its own schedule. Kultr only ever reads what
Navidrome already knows about. So after adding music:

1. Let Navidrome scan (or press **Start a scan** on Kultr's Sync page — it asks
   Navidrome to rescan, which needs an admin account).
2. Wait for it to finish.
3. Press **Check for updates** in Kultr.

The Sync page shows Navidrome's scan status and track count next to Kultr's own,
so you can see at a glance which side is behind.

---

## What is stored, and where

Everything lives in IndexedDB under the origin you loaded Kultr from.

| Store | Contents |
|---|---|
| `songs`, `albums`, `artists`, `playlists`, `genres` | The library mirror |
| `analysis` | InjeKt measurements, one row per analysed track |
| `offline` | Audio files you explicitly saved, as blobs |
| `history` | What you played in this browser, when, and for how long; plays not yet delivered to the server are marked pending |
| `meta` | Sync state |

Rough sizes: the mirror is about 1 KB per track, so 50,000 tracks is ~50 MB.
Analysis is a few hundred bytes per track. Offline audio is whatever your files
weigh.

Browsers grant storage by quota and can evict it under pressure. **Offline →**
shows what your browser has offered and how much is in use. To make eviction
unlikely, install Kultr as an app (PWA) — installed apps get persistent storage.

---

## Clearing it

- **Sync → Clear the local library** — removes the mirror only. Settings,
  offline files, history and analysis are kept. Sync again to rebuild.
- **Settings → Reset Kultr** — removes everything, including saved servers.

Neither touches your Navidrome server. Favourites, ratings, playlists, play
counts and last-played times live there and come back on the next sync.

---

## Listening data

Play counts are the server's, not the browser's. Each play is written to the
local history marked *pending* and scrobbled to Navidrome with the time it
happened; once Navidrome has it, the mark is cleared. If the server cannot be
reached, the play stays pending and is sent later — on the next sync, when the
browser comes back online, or from **Listening → Refresh from server** — still
with its original time. **Clear** on the Listening page keeps pending plays, so
clearing never loses one.

Coming the other way, albums arrive with their own play count and last-played
time. When those differ from the mirror, the album was played somewhere — here
or on another device — so **Check for updates** re-reads its tracks, which brings
their counts and last-played times across. The same check runs, cheaply, when
you come back to the Kultr tab after a while away.

---

## Offline

The library mirror makes *browsing* work offline. Playing offline additionally
needs the audio, which you download with the **Sync offline** button. There is
one on every album, artist, playlist, genre and favourites page, on the Songs
and Albums and Artists pages (where it follows the current filter), and on the
Offline page itself for the entire library.

It is incremental. The button tells you how many tracks are actually missing,
and pressing it again when nothing is missing does nothing and says so. What
counts as "already downloaded" depends on where downloads go: a record in the
browser, or an actual file still present in your folder — so deleting files
yourself is noticed and they are fetched again next time.

You can also tick tracks (shift-click for a range) and download, delete or
queue the selection in one action, or drag an album onto the **Sync offline**
drop target.

### Where downloads go

**Settings → Offline → Download location.**

In the app for Linux and Windows, downloads go to **Kultr's own folder**, which
it makes inside your Music folder, or to **a folder** you pick. In a browser
there are two choices:

- **This browser** — works everywhere. The files live in IndexedDB and only
  Kultr can reach them, and the browser may evict them if storage runs short.
- **A folder** — you pick a folder once and the files land there. Chromium
  browsers only; Firefox and Safari have no way to grant a web page access to a
  folder.

In a folder every album gets its own: `Artist - Album/01 Title [id].ext`. The
artist is the album's, so songs with guests stay together, and a second disc's
songs start with `2-01`. Anything else on your machine can play the files too.
Up to 1.23.1 all songs were in the folder itself; the app for Linux and Windows
moves those into their album folders when it starts, without downloading them
again. In a browser they stay where they are and play on.

While songs download, the Offline page lists every one of them with its own
progress: what is loading, what failed and why, what is next and what is done.

A web page cannot be given an arbitrary path — it can only write where someone
has explicitly pointed it through a file dialog. That is why this is a picker
rather than a text field. If no location has been chosen the first download in a
browser asks.

With **Prefer offline copies** on (the default), a saved track always plays from
the browser rather than streaming — which is also nice on a metered connection
even when the server is reachable.

The app shell itself is cached by a service worker, so Kultr opens with no
network at all once you have loaded it once.
