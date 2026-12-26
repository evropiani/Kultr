# FAQ

### Does Kultr replace Navidrome?

No. Navidrome holds your music, scans it, and serves it. Kultr is a different
front end for it. Navidrome's own interface keeps working exactly as before,
and you can use both.

### Do I need Navidrome at all?

No. Kultr plays the music in a folder on your computer by itself: choose
**Choose a music folder** on the sign-in screen and it builds albums, artists,
covers and lyrics from the files. Crossfade, InjeKt, Karousel, stations, the
planner and the equaliser all work the same. What needs a server is anything
that lives on one: share links, internet radio, and favourites and playlists
that follow you to your phone. Those stay on the computer instead, so export
your settings (or keep Navidrome) if you want them elsewhere.
[Without a server](../README.md#without-a-server) has the details for each
browser.

### Is there a desktop app?

Yes, for Windows (an installer, or a portable `.exe` that runs from a USB
stick) and Linux (AppImage and `.deb`), on the
[releases page](https://github.com/evropiani/Kultr/releases/latest), and for
Linux also as a Flatpak from [evropiani.com](https://evropiani.com/Kultr/#download),
which updates with your other apps. It is not on Flathub. It is the
same app with everything inside it, so it opens with no internet connection,
reads music folders straight from disk without browser prompts, and connects
to Navidrome whenever you sign in to one. [INSTALL.md](INSTALL.md#desktop-app-windows-and-linux)
walks through it. On a Mac, or anywhere else, use the web version — install it
as an app from the browser's menu and it works offline too.

### Is Kultr available in other languages?

English and German. It follows your browser's language (the desktop app, your
system's); **Settings → Appearance → Language** picks one for this device.
The German uses the same words as Kultr for iOS and Android, and the command
bar understands German too: “spiele Nachtfahrt”, “schlaf in 30 Minuten”,
“öffne Einstellungen”. The release notes stay in English.

### Do I have to install it? What is evropiani.com/KultrWeb?

The web version at <https://evropiani.com/KultrWeb/> is the same app, served
from GitHub Pages. It has no backend, stores no data on any server, and
connects to whatever Navidrome you point it at. Use it as it is, or as a way to see the
thing before committing to an install.

Two caveats: your server has to be reachable over HTTPS, because an HTTPS page
cannot talk to a plain `http://` address (Navidrome itself already allows the
connection — [CORS.md](CORS.md) covers what can get in the way), and you are
trusting a page on the internet with your password. Self-hosting takes about a
minute and has neither problem.

### Where is my password stored?

In your browser. Subsonic authentication hashes the password with a fresh
random salt on every request, so the client has to keep the password itself —
a stored token is not possible. Turn off **Stay signed in** and it is held only
until you close the tab. It goes to your own server and nowhere else, unless
you [sign another device in with a code](KONNEKT.md#signing-in-with-a-code).

It is never sent anywhere except your own server.

### Does it phone home?

No. Kultr makes requests to exactly one host: your Navidrome. No analytics, no
error reporting, no fonts from a CDN, no external APIs. The whole thing is
static files.

The one exception is the desktop app, which asks GitHub once a day whether a
newer release exists (the same public page anyone can open) and offers to
open it if so. It sends nothing about you or your library, never downloads
anything by itself, and quietly does nothing when there is no internet.

### Why does it download my whole library?

Metadata only — names and relationships, about 1 KB per track. That is what
makes browsing and searching instant, and what lets the app work when the
server is unreachable. Audio is streamed as normal unless you explicitly save a
track offline.

### Will syncing hammer my server?

A full sync is one request per album, six at a time. A few thousand albums
takes a minute or two. Afterwards, **Check for updates** is a handful of
requests. Details and numbers in [SYNC.md](SYNC.md).

### What is InjeKt?

Kultr's mixing engine, and the reason the K is capitalised. It measures every
track — tempo, beat grid, musical key, energy, where the intro ends and the
outro starts — and then *injects* the next track into the current one at a
point that works musically: beat-matched, on a downbeat, with the basslines
swapped over so two kick drums never fight.

Unlike a plain crossfade it is not a fixed number of seconds. A pair of tracks
that sit well together gets a long blend; a pair that clash get a short one, or
a filter sweep instead. It also shows its working — the InjeKt tab tells you
both tracks' tempo and key and exactly what it decided and why.

See [INJEKT.md](INJEKT.md).

### Does InjeKt send my music anywhere?

No. Analysis decodes the audio in your browser and the results stay in your
browser. Nothing is uploaded and nothing is written to your server.

### Why is the equaliser greyed out?

Kultr is in compatibility mode, which plays through the browser's plain audio
element instead of Web Audio. Playback and crossfade work; the EQ and InjeKt's
bass swap need Web Audio. It happens when **Settings → Audio → Audio engine**
is set to Compatibility, when the browser cannot run Web Audio, or when Kultr
notices the audio coming through Web Audio silent and switches over to keep it
playing. The row in Settings says which mode is active; set it back to Auto
and reload.

### Does it work with Airsonic / Gonic / Ampache / other servers?

Mostly — they were tested in September 2026. Gonic works but counts each play
twice. Supysonic and Ampache work once you switch on **Send the password in
plain form** under Advanced options on the login screen. Airsonic-Advanced does
not connect. The details are under
[Compatibility](../README.md#compatibility) in the README. Navidrome is what
Kultr is built and tested against, so that is what is supported; reports about
other servers are welcome.

### Can several people use one install?

Yes. Kultr is static files — everyone loads the same app and logs in with their
own Navidrome account. All state is per browser, so people do not see each
other's queues, history or offline tracks. Kultr adds no accounts of its own;
permissions are whatever Navidrome says.

### Can I connect to more than one server?

Yes. Add another from the account menu, and switch between them. Each keeps its
own mirror.

### Does it scrobble to Last.fm / ListenBrainz?

Kultr scrobbles to Navidrome, and Navidrome forwards to whatever you have
configured there. So set Last.fm or ListenBrainz up in Navidrome and it works.

### Is my listening history lost if I clear the browser?

No. Every play is sent to Navidrome, with the time it actually happened, and
Navidrome keeps each track's play count and last-played time. Recently played,
most played and the Listening page are built from those, so they come back with
the next sync and match what you see on other devices. A play made while the
server is unreachable waits in the browser and is sent once it is back.

The one thing that is per-browser is the day-by-day chart on the Listening
page: Navidrome keeps a count per track rather than a log of every play, so
there is nothing on the server to draw it from.

### Can it edit tags or delete tracks?

No, by design. Kultr reads your library and writes only the things Subsonic
supports: favourites, ratings, playlists and play counts. Tag editing belongs
in a tagger; deletion belongs nowhere near a music player.

### Does it use a lot of battery or data?

Streaming is streaming. Two things are Kultr-specific:

- During a crossfade two tracks stream at once, briefly.
- InjeKt analysis streams each track once at 96 kbps, the first time it is
  played or comes up next. On a metered connection, run the bulk analysis at
  home first (analysis is cached), or turn off **Analyse ahead** so only the
  current and next track are ever fetched for it.

The blur effects cost GPU. Set **Surface blur** to **Reduced** or **Off** on a
laptop running on battery.

### Why is it called Kultr?

It is short, it was available, and the silver K looked good.

### How do I get rid of it?

[Uninstalling](INSTALL.md#uninstalling). Nothing on your Navidrome server is
affected — favourites, playlists and play counts live there.
