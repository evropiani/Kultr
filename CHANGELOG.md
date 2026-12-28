# Changelog

Every change to Kultr, newest first, with the date and time it was made.
Times are UTC. Versions follow [semantic versioning](https://semver.org):
the middle number moves when features arrive, the last one when things are
only fixed.

---

## 1.24.1 — 2026-12-28

### 2026-12-28 12:37 — Safer build tools

- **The apps for Linux and Windows are built with newer tools.** Two packages
  used to build them had known security problems. They were never part of Kultr
  itself, so nothing changes in the app.

## 1.24.0 — 2026-12-28

### 2026-12-28 10:48 — A folder for each album, and every song as it downloads

- **Downloads are sorted into albums.** In your folder, each album now has its
  own: "Artist - Album", with the songs numbered inside. Songs with guests stay
  with their album.
- **What you have already is sorted too.** The app for Linux and Windows moves
  your songs into their album folders the first time it starts. Nothing is
  downloaded again.
- **See every song as it downloads.** The Offline page lists them all, each
  with its own progress: what is loading, what is next and what is done.
- **Songs that fail are named,** with the reason, and stay listed until you try
  again or close the list.
- **The mark in the sidebar stays on its page** while something downloads.

## 1.23.1 — 2026-12-28

### 2026-12-28 09:55 — Sync offline works on Linux and Windows

- **Kultr can make its own folder for downloads.** The app for Linux and
  Windows now offers "Kultr's own folder" in place of "Inside this browser": a
  folder called Kultr in your Music folder, with nothing to choose. You can
  still pick another one.
- **Choosing a folder does something again.** The app turned every folder down
  and said nothing about it.
- **Downloads in a folder play after a restart,** also with no connection to
  your server.
- **Songs with very long names,** in Arabic or Japanese for example, are saved
  too.

## 1.23.0 — 2026-12-27

### 2026-12-27 01:30 — A new start, a new sign-in

- **Kultr opens with a line that draws its K.** The button comes when the K is
  there, or press Enter or Space to go straight in. With reduced motion the K
  is simply there.
- **Signing in is one card that grows.** Server, username, password, one after
  the other. What is done stays above with a tick, and a click changes it.
- **Kultr looks for your server straight away.** It says what it found before
  you type a password. Type the address as you know it, without `https://` or
  a port, and it tries what that can mean.
- **"Welcome",** with covers from your library.
- **Sign in with a code.** Signed in on another device already? The new one
  shows a code, you enter it there under Konnekt and say yes. Both need this
  version: 1.23 here, 2.7 on the iPhone, 2.8 on Android.
- **New introduction.** Shorter, with drawings, and with Konnekt and song
  editing in it.
- **Cards and pop-ups are solid now.** What's new, Konnekt, menus, messages and
  the queue were see-through, and hard to read on some computers, Linux above
  all.

## 1.22.0 — 2026-12-26

### 2026-12-26 18:30 — Konnekt

- **Play on device is now Konnekt.** It has a new name, and your linked
  devices stay linked.
- **Share your music with a code.** Show a code or QR code, scan or type it on
  another device, and play your music there. It works on other networks too,
  and the other device doesn't need your login.
- **You decide who stays connected.** Shared devices have their own list in
  the player. Click ✕ to disconnect one. Connecting again takes a new code.
- **Real volume control.** The volume slider now changes the other device's
  own volume. In a browser it changes Kultr's.
- **On or off, right in the player.** You no longer have to open Settings to
  switch Konnekt on or off. The Konnekt button is in the top bar too.

## 1.21.0 — 2026-12-23

### 2026-12-23 18:45 — A start screen

- **Kultr opens with its K and a button.** The button says something else
  every time ("Let’s listen", "Drop the needle", "Hit it!" and 17 more).
  Press it, or Enter or Space, and the screen fades away over a second. Kultr
  gets ready behind it, and no song starts by itself.
- What's new, the tour and announcements wait until the screen is gone.
- **Linux: Kultr's page in the software apps** has more screenshots, a fuller
  description, and links to evropiani.com and to @evropiani on Discord.

## 1.20.0 — 2026-12-23

### 2026-12-23 17:30 — Kultr as a Flatpak

- **Linux: Kultr is also a Flatpak now,** from evropiani.com. Install it once
  and new versions come with the rest of your system's updates. The button is
  on https://evropiani.com/Kultr/#download, or run
  `flatpak install https://evropiani.com/flatpak/Kultr.flatpakref`. The
  AppImage and the `.deb` stay as they are.
- The Flatpak sees your music folder and the folders you pick, not the rest
  of your files. It starts with settings of its own: to take yours along,
  export them in the Kultr you have (Settings) and import them there.
- **The web version moved to https://evropiani.com/KultrWeb/.** The old
  address, web.kultr.cc, is offline.
- Announcements come from evropiani.com only.

## 1.19.0 — 2026-12-23

### 2026-12-22 23:30 — Downloads your server no longer has, and a big round of fixes

- **No longer on your server.** The Offline page now lists the downloads whose
  song isn't on your server any more, because the file was removed there or
  the song got a new entry after its file or tags changed. They counted
  before, but showed up nowhere. Play them, or delete them one by one or all
  at once. Kultr says when one is only an older copy of a song you still have.
- **Play on device: linking is safer.** Both devices show six digits instead
  of four, and nobody else in your Navidrome account can make them match any
  more. A new device also asks "Did you just allow this device?". Devices that
  are linked stay linked. **Linking a new one needs the newest Kultr on both:**
  1.19 here, 2.5 on the iPhone, 2.6 on Android.
- **Removing a device** needs your server now, and says so when it can't be
  reached. Before, the removed device could come back on its own.
- **Playlists:** removing a song from a list that was sorted took out another
  one. It takes the right one now, also when the playlist changed on another
  device meanwhile. A deleted playlist is really gone, and a playlist that
  can't be read right now keeps its songs.
- **Sync:** an album whose songs couldn't be read stayed empty until a full
  sync. It is tried again the next time, and Kultr says what it couldn't read.
- **Downloads:** an error from the server was saved as if it were the song.
  Such a download fails now, and old ones are fetched again. Files that
  couldn't be deleted from your folder stay on the list.
- **Player:** picking two songs quickly could play one and show the other;
  *stop after this track* works with crossfade; a queue longer than 500 songs
  comes back at the right place after a restart; songs added while shuffled
  stay when shuffle goes off; the play and pause keys no longer do the
  opposite of what they say.
- **Song editor:** when the connection drops while a file is being replaced,
  Kultr connects again, looks, and puts things right. If it can't tell, the
  original stays under Settings → Song editing instead of being deleted.
- **Stay signed in** now counts for each server by itself.
- **Local music:** a folder that can't be read for a moment no longer empties
  your library.
- **Plays from offline** are kept until the server takes them, and only go to
  the server they were made on.
- **Safer all round:** Kultr only runs its own scripts, asks before it uses a
  stylesheet from an imported settings file, keeps your sign-in out of the
  picture cache, and the desktop app answers only its own window. The server
  that comes with Kultr stops loading a song when you skip it, and drops
  headers that could sign someone in as another user. If a sign-in proxy in
  front of Kultr sets one, name it in `KULTR_USER_HEADER`.
- All the parts Kultr is built with are up to date, Electron 44.13 included.

## 1.18.2 — 2026-12-21

### 2026-12-21 22:45 — Play on device keeps its remote control

- **The queue stays up to date.** Playing and pausing again about two and a
  half seconds later could make a connected device look gone for a moment. The
  device controlling the music then stopped hearing about changes to the
  queue. The same fix comes with Kultr 2.4.1 for iPhone and 2.5.1 for Android.

## 1.18.1 — 2026-12-21

### 2026-12-21 21:16 — Play on device between two accounts

- **Devices with different libraries** (linked with a code) now follow each
  other's queue: the remote control moves along to the next song, and jumping
  to a song, moving or removing one works. In 1.18.0 it only did with the same
  Navidrome account.
- After a short dropout of the connection, the remote control hears about
  changes to the queue again.

## 1.18.0 — 2026-12-21

### 2026-12-21 21:10 — Play on device

- **Play on one device, control it from another.** Click the new devices
  button next to the volume and pick a device: the music carries on there
  from the same second, with the same queue, and this Kultr becomes its
  remote control for play, pause, skip, seek, volume and the queue. Pick
  **This device** to bring it back. It works between Kultr in the browser, on
  Windows and Linux, at home or away; the iPhone and Android follow with their
  next updates.
- **Linking.** Turn **Play on device** on once on each device. Devices with
  the same Navidrome account find each other, and a new one is allowed once
  on a device you already use. Any other device links with a code. **Settings
  → Play on device** lists them, and removes them.
- **Private.** Your devices talk through Kultr's own messenger at Cloudflare.
  What they say is encrypted, so only your devices can read it; your music
  and your server's password never go through it. How it works, and what it
  can't do, is in [docs/KONNEKT.md](docs/KONNEKT.md).
- The button for Chromecast and AirPlay is now called **Cast to a TV or
  speaker**.

## 1.17.1 — 2026-12-14

### 2026-12-14 13:30 — Kultr's new home: evropiani.com

- **Announcements from evropiani.com.** Kultr now looks for its short
  notes at evropiani.com, the new home of all the K apps, and still asks
  kultr.cc when evropiani.com can't be reached. Nothing shows twice.
- **No more Reddit.** The r/Kultr link is gone from Settings → Get in touch
  and from the desktop app's Help menu. Questions and ideas are welcome on
  Discord (@evropiani).
- **Kultr in the browser** now also opens at evropiani.com/KultrWeb (sign
  in once there). web.kultr.cc stays where it is, with your servers and
  settings.

## 1.17.0 — 2026-12-11

### 2026-12-11 19:35 — Edit songs in the desktop app

- **Edit songs.** In the Kultr app for Windows and Linux, a song's menu has
  **Edit song…**: trim its start and end, cut parts out of the middle, and
  change its title, artist, album, album artist, number, year, genre,
  lyrics and cover. The waveform shows what stays; drag the handles, nudge
  them by a tenth of a second, zoom in up to 16×, and **Hear it** plays a
  few seconds around a cut as it will sound. **Edit album…** on an album
  changes the album, album artist, year, genre and cover in every song at
  once. MP3, FLAC, M4A (AAC and Apple Lossless), WAV and AIFF files can be
  edited; Ogg and Opus can't.
- **Original quality.** Nothing is re-encoded: MP3 and AAC are cut at the
  nearest frame (a few hundredths of a second), FLAC and Apple Lossless at
  the nearest block (about a tenth of a second), WAV and AIFF to the sample.
- **Saved on your server.** Navidrome can't change music files itself, so
  Kultr saves edited songs straight into the music folder over SFTP or
  WebDAV, with a login you set up once in **Settings → Song editing** (your
  seedbox's, for example), then asks Navidrome to scan. Only Navidrome
  admins see any of this. The login stays on this computer, with the
  password encrypted where the system allows it, and is never in a settings
  export. With music on this computer, edits are saved over the files in
  your music folders.
- **A week to change your mind.** Before a song is saved over, its original
  is kept on this computer for 7 days, listed in **Settings → Song
  editing**, where **Put the original back** undoes an edit.
- The web version doesn't have the editor: a browser can't open an SFTP
  connection, and a seedbox's WebDAV doesn't take uploads from a web page.

## 1.16.0 — 2026-12-09

### 2026-12-09 17:51 — Announcements from kultr.cc

- **Announcements.** Now and then Kultr shows a short note when it opens,
  for example about a new K app to try or an update worth getting. Close it
  (or follow its button) and that note is gone for good in this browser or
  desktop app; the next new one shows up without updating Kultr. Kultr
  looks for them at kultr.cc when it opens and when you come back to it, at
  most every ten minutes. Offline, nothing shows. The same notes reach
  Kultr on iPhone and Android and the other K apps.

## 1.15.1 — 2026-11-09

### 2026-11-09 17:44 — The sign-in page scrolls on phones

- **Fixed:** on a phone (and in any short window) the sign-in page was cut
  off below **Stay signed in**, and it could not be scrolled, so **Connect**
  and the rest of the page were out of reach. The page now scrolls on its
  own: it starts at the top when it is taller than the screen, keeps the
  last button clear of the browser's toolbar, and stays centred when it fits.

## 1.15.0 — 2026-11-09

### 2026-11-09 13:05 — Suggested songs under a playlist

- **Recommended songs.** At the bottom of a playlist you can change, a few
  songs that would fit, each with a **+**. Add one and it goes to the end
  of the playlist, and the suggestions turn to songs like the one you just
  added ("More like …"). **Refresh** offers different ones. An empty
  playlist starts from what you play most. Suggestions come from the same
  picker as Karousel: your server's similar songs and artists when it has
  them, then your own library's artists, genres and favourites, never a
  song already in the playlist. It works with music on this computer too,
  and in German. Playlists someone else owns show none.

## 1.14.1 — 2026-11-08

### 2026-11-08 22:10 — The desktop app in German, and new screenshots

- The desktop app's own menu and dialogs (**Check for updates…**, the update
  notice, the folder picker) follow the system language, English or German.
- A new crate or station starts with its name in the app's language
  ("Neue Kiste", "Neue Station") instead of always in English.
- The README shows the new pages: stations, the energy planner, a crate and
  Kultr Studio. The FAQ answers whether you need Navidrome at all, what the
  desktop app is and which languages Kultr speaks, and Troubleshooting has
  sections on music on this computer (no music found, folder permission,
  split albums, covers) and the desktop app (SmartScreen, the AppImage,
  ports, where it keeps its data).

## 1.14.0 — 2026-11-08

### 2026-11-08 21:45 — Kultr in German

- **Deutsch.** Every screen, notice, error and tooltip in Kultr now has
  German, using the same words as Kultr for iOS and Android (Mediathek,
  Warteliste, Kisten, Energieplaner, Stationen and the rest). It follows
  your browser's language; **Settings → Appearance → Language** picks
  English or Deutsch for this device, and switching takes effect at once.
  Dates, durations and counts follow the language too. The release notes
  stay in English, as in the other apps.
- **Commands in German.** The command bar already understood German; what it
  is about to do is now said in German as well ("Einstellungen öffnen").
- The InjeKt explanation in the player and the transition panel says how
  far each track was stretched as +2.1% / −1.3%, in either language.
- For music on this computer, the ••• menu in German no longer offers
  *Sync offline* and *Copy share link*, which it did because the check
  compared English names.
- A test checks that every line Kultr shows has German, with its
  placeholders intact, the way the Android app's test does.

## 1.13.0 — 2026-11-08

### 2026-11-08 17:53 — Crates, notes and tags, Kultr Studio, widgets on Home

The last of the big features from Kultr for iOS and Android, in the same
shapes so they travel between the apps in a settings file.

- **Crates.** Folders of albums, artists and tracks, under Library → Crates.
  Fill one by hand — **Crate** on an album or artist page, *Add to a crate…*
  in a track's ••• menu, or **Crate** for a selection — or by rules: rating,
  years, genres, tags, favourites, never played, when it was added. Play or
  shuffle it, and keep it as a playlist on your server (or on this computer)
  that follows it whenever it changes. "open gym" and "play gym" work in the
  command bar.
- **Notes and tags** on any album or artist: what you think of it, which
  pressing it is, and tags like *gym* or *vinyl*. Only you see them. A
  station or a crate can play everything with a tag.
- **Kultr Studio**, in the sidebar and Settings → Appearance: start from
  Cream, Night, Ember, Paper or Console, change the colours, corners, covers
  and playhead, and write the full player's info line yourself, like
  `{year}{?genre: · {genre}}{?bpm: · {bpm} BPM}`. Share a style as a
  `kultr://style/…` link or a `.kultrstyle` file; one made on the iPhone or
  Android opens here, and the other way round.
- **Widgets on Home**: now playing (with play and skip), your listening this
  week against your usual, the next mix, a station, a crate, or a shortcut
  for anything you would type in search, small or across the width. Change
  them in Settings → Home page.
- Winding down before sleep puts the calmest picks first exactly as the
  other apps do: by energy and a little by tempo, unknown ones in between.

## 1.12.0 — 2026-11-08

### 2026-11-08 17:36 — The monthly recap, What's new and Rediscover

More from Kultr for iOS and Android.

- **Monthly recap**, from Listening: what you played in this browser in a
  month — the time and how it compares with the month before, the plays,
  the artists, the tracks heard for the first time, the busiest day, and
  your most played songs, artists and albums. Pick an earlier month, or play
  the top songs.
- **Save the session.** The new button at the top of Up next keeps what
  you've played, or the whole queue, as a playlist.
- **Rediscover**, a shelf on Home: albums you hearted or played a lot and
  haven't played for a year. It and the Stations shelf are added to Home
  once; either can be switched off in Settings → Home page.
- **What's new.** After an update Kultr shows what changed in every version
  since the one you last saw, once. The whole update log is in Settings →
  About, beside the version.
- **A welcome** on the first start: a short tour of the library, InjeKt,
  Karousel, stations, the command bar and the look.
- **The scrubber's lens.** Drag the playhead and a lens over it magnifies
  the time and the beats around it, the downbeats in the accent.
- A playlist you make (from the planner, Up next or a selection) is in the
  library straight away instead of after the next sync.
- A library that has never been read in full — a first sign-in, or a switch
  cut short by closing the tab — is read as soon as you connect.

## 1.11.1 — 2026-11-08

### 2026-11-08 17:18 — Up next opens again

- Opening Up next in 1.11.0 stopped the app with an error (a station's
  heading was read in the wrong order). It opens again, and the songs a
  station lines up show under its name.

## 1.11.0 — 2026-11-08

### 2026-11-08 17:12 — Stations, the energy planner and the command bar

Three things from Kultr for iOS and Android, ported with their tests so the
apps behave alike.

- **Stations.** Endless mixes from your own library, on a new Stations page
  and a shelf on Home: Warm Up, Night Drive, Peak Hour, Deep Focus, Wind Down,
  Unplayed gems, Favourites, and one for each decade your library has enough
  music from. Make your own from tempo, energy, key, genre, years, tags,
  rating and when the music was added, with a live count of the tracks that
  fit. Turn the dial (drag, scroll or the arrow keys) to choose; while one
  plays, turning it mixes into the next. A station keeps going like Karousel,
  picking what fits and mixes best, and its songs show under its name in Up
  next. Stations travel in a settings export, in the same shape as on iOS
  and Android.
- **Energy planner.** Draw how a set should feel, calm to peak, for 30
  minutes to two hours, or start from Warm up and peak, Steady, Build or Wind
  down. Kultr picks the tracks whose energy follows the line, that mix out of
  the one before (tempo and key) and are not by the same artist twice in a
  row. Play the set, play from any track, or save it as a playlist.
- **Command bar.** The search field also does things. "play Night Drive",
  "shuffle" and an artist, "shuffle all", "sleep in 30 minutes", "stop after
  this track", "pause", "next", "mix now", "plan an hour", "open settings":
  what it will do shows above the results, and <kbd>Enter</kbd> does it.
- **Hold Next to mix** into the next track instead of skipping, as InjeKt
  would at the end of this one.
- **Wind down before sleep.** In a sleep timer's last 15 minutes, Karousel
  and stations play their calmest picks first (Settings → Playback).
- Crates, notes and tags made in the other apps come across in a settings
  file and are kept, ready for the web to show them.

## 1.10.0 — 2026-11-08

### 2026-11-08 16:50 — Kultr for Windows and Linux

Kultr is now an app for Windows and Linux too, on the
[releases page](https://github.com/evropiani/Kultr/releases/latest).

- **Downloads.** For Windows an installer (`Kultr-Setup-1.10.0.exe`: Start
  menu and desktop shortcut, no administrator rights needed) and a portable
  `.exe` that runs without installing; for Linux an `.AppImage` that runs on
  any distribution and a `.deb` for Debian, Ubuntu and Mint.
- **Works offline.** Everything is inside the download. Kultr opens with no
  internet connection and plays the music on your computer without a server;
  it connects to Navidrome when you sign in to one, plain `http://` servers on
  your own network included.
- **Music folders on disk.** *Choose a music folder* opens the system's folder
  dialog; Kultr reads the folder in place and remembers it, with no
  permission prompts and nothing copied. The page can read only the folders
  you chose.
- **Updates.** The app checks GitHub once a day and offers the new version
  (or *Kultr → Check for updates…* now). Install it over the old one; your
  library and settings stay.
- **Built on every change.** A new workflow builds both from the same web app
  and publishes them to the release for each version.
- **Reset Kultr** now also forgets your music folders and what Kultr kept for
  them, and deletes music imported into the browser.

## 1.9.0 — 2026-11-08

### 2026-11-08 16:40 — Music on this computer, without Navidrome

Kultr no longer needs a server. Point it at the folder your music is in and it
builds the library from the files, the way Kultr for iOS and Android do.

- **Getting started.** The sign-in screen has a second card, *No server? Play
  the music on this computer*: **Choose a music folder** reads a folder where
  it is (Chrome, Edge); **Import a folder** and **Import files** copy music
  into Kultr's own storage in the browser for Firefox and Safari, which cannot
  keep a folder open. Settings has a new **Music on this computer** panel to
  add, rescan and remove folders.
- **Tags.** MP3 (ID3v1, ID3v2.2–2.4, with lengths from Xing/VBRI), FLAC,
  AAC/M4A, Ogg Vorbis, Opus, WAV and AIFF: title, artist, album artist, album,
  track, disc, year, genre, length, lyrics and the embedded picture. Ported
  from Kultr for iOS, with its tests, so the apps read files the same way.
- **Albums.** Built as on iOS: same-named albums by different artists stay
  apart, a two-disc album stays together, an album with several artists and
  no album artist is by *Various artists*, an untagged file takes its name
  from itself and its album from its folder. Covers come from a `cover.jpg` or
  `folder.jpg` beside the files (or the only picture there), otherwise from
  the first file with a picture inside it, shrunk to 600 pixels.
- **Everything else works.** Favourites, ratings, play counts, recently
  played and playlists are kept by Kultr on this computer; crossfade, InjeKt,
  Karousel, the equaliser, lyrics and search work as with a server.
- **Quick rescans.** Only new and changed files are opened, so checking for
  new music after the first scan takes seconds. A folder that cannot be read
  right now (a drive unplugged, permission not given again yet) keeps its
  music in the library; a banner offers **Allow** when Chrome wants to be
  asked again.
- **Each library its own.** Switching between a server and the music on this
  computer — or between two servers — now clears the library mirror and reads
  the new one, so songs from one never turn up in another.
- **Not offered for local music:** *Sync offline* (it is offline already),
  share links and internet radio. *Save file to disk* saves a copy of the file.

## 1.8.0 — 2026-11-06

### 2026-11-06 09:17 — Cream, the look of Kultr for iOS

Kultr on the web now looks like Kultr for iOS: cream pages with paper panels
and warm black text, warm charcoal in the dark theme, and one orange for
whatever you can tap. Colour is flat everywhere; the album cover is the only
colourful thing on screen.

- **Colours.** Cream `#F6F0E5` with paper `#FFFCF6` panels in light mode;
  charcoal `#1C1A17` in dark; night mode stays pure black, now with warm
  grey panels. The accent is orange `#FF7A3D`. On cream any accent is drawn
  deeper until it reads as text there (the orange becomes `#B24C1D`), and
  whatever sits on a solid accent is white or warm ink, whichever reads —
  the same rules as the iOS app, so the two match colour for colour.
- **No gradients.** The drifting glow behind the app, the accent wash and
  the shine along every panel's edge, the gradient buttons, switches and
  playhead, and the shaded placeholders are all gone. A placeholder is sand
  with the initials or icon in the accent.
- **Buttons.** Pills are solid, as in Apple Music: the one action that leads
  is orange, the rest are sand with an orange label. Play and Shuffle on
  album, artist, playlist and genre pages are both sand, as on iOS.
  Segmented controls, the full player's tabs included, are a sand track with
  the choice lifted out on paper. A song's ••• is orange.
- **Headers.** Album, artist, playlist and genre pages lose the small
  all-caps label over the title. A home shelf's title is a bold heading that
  opens the full list, in place of an icon and a See all button.
- **The full player** is the page colour, and the year, genre, format and
  bitrate under the title are one quiet line instead of a row of pills.
- **The icon** is the K in orange on cream, from the iOS app: favicon,
  installed-app icons, Apple touch icon, the sidebar and the sign-in screen.
  The installed app's splash screen is cream to match.
- **Settings → Appearance** has the iOS app's nine accent swatches, plus any
  colour you like. Border opacity now applies to neutral borders too.
- **Defaults.** New visitors get the theme their device uses, a fixed orange
  accent, neutral borders and no cover behind the pages. Existing installs
  move to those once: the periwinkle that was the default becomes orange,
  colour from artwork and the blurred cover behind pages switch off, and
  borders go neutral. A colour you picked yourself, and your theme, are
  kept, and all of it can be switched back in Settings → Appearance.

Contrast was checked for every pair that carries text: the orange label on
sand gets a touch of ink so it passes 4.5:1 for every swatch, and secondary
text in the dark theme is a little brighter than on iOS for the same reason.

---

## 1.7.0 — 2026-10-07

### 2026-10-07 08:45 — Karousel

**Karousel** comes to Kultr on the web, as it did to Kultr for Android, from
KultrDL. Tap the shuffle button once for shuffle, a second time for
Karousel, a third to turn both off. With it on, when the queue gets to its
last track, more music like what has been playing is added, and it keeps
going for as long as you listen. It replaces "Keep playing similar music"
(same setting, on by default as before; now **Settings → Playback →
Karousel**).

- Where the songs come from: your server's similar songs to the track
  playing, the best-known songs of artists like the ones playing and of
  those artists themselves (Navidrome with Last.fm), and the library's songs
  by any of them; then the same genres, then what you play most and have
  hearted. Offline, only downloaded songs are offered. With InjeKt on, the
  similar songs that mix best out of the track playing come first.
- No more than two songs by one artist in a batch, never the same artist
  twice in a row, nothing already queued or played in the last three hours
  (the same song on another album or remastered counts as the same).
- Its songs show under a **Karousel** heading in Up next, in the queue panel
  and the full player. They survive a reload, and leave the queue when
  Karousel is turned off. Songs you add to the queue yourself go ahead of
  them.
- Turning it on after the queue has run out plays on. Turning it on switches
  repeat off, and turning repeat on tells you Karousel waits for it.
- Shuffle and repeat sit on a tinted disc while they're on, and the shuffle
  button shows ∞ while Karousel is on. <kbd>S</kbd> steps through the three
  states like the button.

The old "keep playing" picked from the same artist, genre or library and
sorted by how well tracks mix; Karousel goes wider (similar artists, your
favourites), keeps any one artist from taking over, and leaves out what you
heard in the last three hours. The two quick mixes on the home and artist
pages are unchanged.

Fixed along the way:

- **Skipping twice in quick succession stopped the music.** With a fade on
  skip, the first skip's fade-out finished after the second skip had already
  put the new track on that deck, and paused it — the player still showed
  it playing. 1.6.1 did it every time in testing; now a fade only finishes
  if nothing newer has started on its deck. A skip in the middle of an
  InjeKt mix also no longer leaves the bass swap or filter sweep on the deck
  it reuses.
- **Queue changes made while paused were not saved.** The queue was only
  written while a track played, so adding, removing or reordering while
  paused was lost on a reload.
- Karousel's "never the same artist twice in a row" could still put two
  together at the end of a batch; it now looks ahead. (Kultr for Android has
  the same slip.)

---

## 1.6.1 — 2026-10-04

### 2026-10-04 22:55 — A new app icon

The K is now a rounded blue outline on a dark grey tile. It replaces the
engraved K everywhere: the browser tab, the installed-app icons, the Apple
touch icon, the sidebar, the sign-in screen and the top of the README.

The icons are rebuilt from the artwork's two colours and the K's traced
outline rather than resized from the picture itself, so every size is crisp
and free of compression noise, and each file is a fraction of the old size.
They are cut as before:

- **Favicon, sidebar, sign-in, and the regular app icons** show the tile with
  rounded corners and a transparent background.
- **The Apple touch icon** fills the whole square, for iOS to round.
- **The maskable icon** (Android home screens) shrinks the K slightly so it
  stays clear of any shape the launcher cuts, with the grey running out to
  the edges.

The README screenshots were retaken, since the sidebar and sign-in screen show
the icon.

---

## 1.6.0 — 2026-10-03

### 2026-10-03 22:11 — Night mode

A new switch under **Settings → Appearance → Theme**: **Night mode**, the dark
theme in pure black for OLED screens. On those, a black pixel is a pixel
switched off, so it saves battery and is the easiest thing to look at in a
dark room.

- The background is black, and so are the panels — they are told apart by
  their edges alone, which still take the accent colour if you have that on.
- The artwork glow behind the app and the blur are switched off with it:
  there is nothing left to blur, and both cost battery.
- Menus, dialogs, the queue and the player bar are a solid near-black, so
  nothing shows through them now that there is no blur to hide it.
- It applies whenever the dark theme is showing, so with **Theme → System**
  it comes on when your device goes dark and off when it goes light.
- It is set before the app starts, so a reload goes straight to black rather
  than flashing grey first, and the browser's address bar turns black too.

Checked on the albums page with a track playing: pure-black pixels went from
0% of the screen to everything but the cover art.

---

## 1.5.3 — 2026-10-02

### 2026-10-02 22:10 — r/Kultr in the app

**Settings → About → Get in touch** now links the subreddit,
r/Kultr, beside the Discord handle, each
with its own mark. On a phone the two links move onto their own line under
the description instead of squeezing it into a narrow column.

---

## 1.5.2 — 2026-09-25

### 2026-09-30 07:00 — r/Kultr

Kultr has a subreddit, r/Kultr. The README
links it next to Discord, both under the title and at the end.

Documentation only; the app is unchanged.

### 2026-09-25 10:56 — The web version, not a demo

web.kultr.cc is the full app running in the browser, so the README, FAQ,
Install and Troubleshooting guides stop calling it a demo. The GitHub Pages
section of INSTALL.md is now *Publishing your own copy on GitHub Pages*
(links updated).

Documentation only; the app itself is unchanged.

### 2026-09-25 10:29 — Kultr for iOS, in the README

The README and MOBILE.md still called a native iOS app planned. It is out:
**[Kultr for iOS](https://github.com/evropiani/Kultr_iOS)** is now linked at
the top beside the Android app, and the *Phones* section says how to get it
(the IPA from its latest release, sideloaded with a free Apple ID).

Documentation only; the app itself is unchanged.

### 2026-09-25 06:07 — The docs catch up, and stop giving advice that breaks things

The README and the guides said Navidrome does not allow cross-origin requests
by default, so the hosted app would be blocked unless you added CORS headers
in front of it. That is not true: Navidrome has sent
`Access-Control-Allow-Origin: *` on its API and its audio since at least 0.40
(2021) and still does in 0.64. Worse, the nginx and Caddy snippets in
CORS.md *added* a second header — and a browser rejects a response with two,
so following them broke a setup that was working. Checked in front of
Navidrome 0.64 with real nginx and Caddy: the old snippets blocked the API and
the audio, the corrected ones load both.

- **CORS.md** is rewritten around what actually gets in the way: an `http://`
  server with the HTTPS app, a proxy that adds a second header, a login
  gateway answering `/rest` with a login page, or a server other than
  Navidrome. It says not to add headers in front of Navidrome, shows how to
  *replace* them if you want to allow only the hosted app, and has an updated
  diagnosis table.
- **README**, **FAQ**, **Troubleshooting**, **InjeKt** and **Install** say the
  same, and no longer claim the equaliser needs Kultr and Navidrome on one
  address. The FAQ and Troubleshooting now name the real causes of
  compatibility mode.
- **Compatibility** in the README lists how Kultr fared against Gonic,
  Supysonic, Ampache and Airsonic-Advanced in testing, instead of "it will
  largely work".
- **When InjeKt plans**: the README and Troubleshooting still said transitions
  were analysed just before they happen; since 1.5.0 that is as soon as a
  track starts.
- The README's documentation table now mentions the Android app.

Documentation only; the app is unchanged.

### 2026-09-25 05:48 — Favourites can be taken back

Favouriting a track, an album or an artist and then clicking the heart again
did not remove it: the second click favourited it again. Every heart kept its
own idea of the state, but the toggle decided what to do from the copy of the
track the page was drawn with, which a click never updated. It now decides
from what the heart is showing. Fixed on track rows and their menu, the
album's **Favourite** button and the artist's **Follow** button. The full
player's heart also kept the previous track's state after a skip while it was
open; it now follows the track.

### 2026-09-25 05:48 — Transcoded streams play to the end

With **Streaming quality** or **Transcode format** set to something the server
has to convert (MP3, Opus or AAC from a FLAC library, for example), tracks
stalled a second or two before their end and never moved on to the next one,
and seeking could fail.

Kultr asked Navidrome to announce the size of each converted stream in
advance. Navidrome works that out from the bitrate, and when the real output
came out larger it cut the connection at the announced size — the browser was
left waiting for the rest. Tested against Navidrome 0.64 with its transcode
cache off: with the request, 17 of 18 converted streams were cut short;
without it, every one arrives whole, plays to its end, carries on into the
next track and seeks correctly. The duration still shows, from the track's
own metadata.

Original files were never affected, and **FLAC** as the transcode format is
not either: Navidrome sends FLAC files exactly as they are. The setting's
description now says so, and that Navidrome can make FLAC out of the box.

---

## 1.5.1 — 2026-09-24

### 2026-09-24 14:54 — Plays made in the background are counted again

Some plays never reached Navidrome: the first few tracks would show up in its
recently played, then nothing. The ones that went missing were the ones played
while Kultr was not on screen — another tab in front, the window minimised,
the phone locked.

Kultr's playback loop ran on animation frames, and browsers stop sending
those entirely to a page nobody is looking at. So in the background nothing
measured how long a track had been heard, no track ever reached the point
where it counts as played, and nothing was sent. The same loop starts InjeKt
transitions, so those were skipped in the background as well, and tracks
simply ran to their end.

- **The loop keeps going in the background.** When frames stop arriving, a
  timer takes over. Browsers keep timers running for a page that is playing
  audio.
- **Listening is measured by how far the track moved on**, not by how often
  the loop ran. Before, any gap of a second or more between two checks was
  thrown away, which is exactly what a background tab produces. A jump in
  position that the clock cannot account for is a seek, and still does not
  count.

Tested with animation frames switched off entirely: 1.5.0 never sent the play;
1.5.1 sends it once 50 seconds of a 100-second track have been heard, and
playback carries on into the next track.

---

## 1.5.0 — 2026-09-24

### 2026-09-24 13:50 — Listening data lives on your server

Recently played and the Listening page used to come from a history kept only
in the browser, so clearing its storage wiped them, and a phone and a laptop
never agreed. Navidrome already keeps what matters — each track's play count
and when it was last played — so Kultr now uses that, in both directions.

- **Out.** Every play is written down as *pending* and sent to Navidrome with
  the time it actually happened. If the server cannot be reached, it stays
  pending and goes out later — on the next sync, when the browser is back
  online, or from **Refresh from server** — still with its original time, and
  exactly once.
- **In.** Albums come back from the server with their own play count and
  last-played time. When those have moved, the album was played somewhere, so
  **Check for updates** re-reads its tracks. The same cheap check runs when you
  come back to the tab, which is usually when you come back from another device.
- **Jump back in** merges the server's last-played times with this browser's
  history, so plays from every device appear, and all of it returns after a
  fresh sync.
- **The Listening page** is rebuilt on the server's numbers: recently played,
  played the most, and top artists by plays, with a refresh button and a count
  of plays waiting to be sent. The day-by-day chart stays per-browser —
  Navidrome keeps a count per track, not a log of every play — and says so.
  Clearing it keeps plays that have not been sent yet.
- The setting is now called **Send plays to Navidrome** and explains what it is
  for. Internet radio is no longer sent: it is not a library track.

### 2026-09-24 13:50 — InjeKt plans as soon as a track starts

Transitions were planned about 35 seconds before the end of a track. For a
track InjeKt had not seen before, that left the analysis racing the clock, and
the planner could only choose a mix-out point from whatever was left.

Now the next transition is planned the moment a track starts playing: both
tracks are analysed then, and the plan — with its start point, overlap and
tempo changes — shows in the InjeKt panel within seconds. The next track's
audio is still only loaded into the spare deck about 30 seconds before the mix,
so no stream is held open for minutes. Editing the queue, shuffling, changing
repeat or seeking throws the plan away and makes a new one, and a change that
lands while a plan is being made is no longer lost. **Analyse ahead** now looks
one track further, so skipping lands on a ready transition too.

The InjeKt panel also used to keep saying *Not analysed yet* about a track the
plan had just been built from; it refreshes when a plan arrives.

### 2026-09-24 13:50 — Motion that goes both ways

Things animated in and then simply vanished. Now:

- **The full player** slides back down when you close it, as it slid up.
- **The sidebar highlight** slides from the page you were on to the one you
  picked. The slide starts on the click, before the new page renders, so it
  stays smooth even on a heavy page.
- **Switchers** — every segmented control in Settings and the tabs in the full
  player — slide their highlight the same way, and a new tab's content fades
  in.
- **Settings sections** grow open and shrink shut instead of appearing.
- **Pages** rise into place on navigation.
- **The queue, dialogs, menus, notices, the selection bar and the phone menu's
  backdrop** animate out as well as in. Menus grow from the corner nearest the
  pointer.
- **Reordering home shelves** in Settings slides the two rows past each other.
- The selection bar used to lurch sideways as it appeared; fixed.

All of it is quick, and **Reduce motion** (or the system setting) turns it off.

### 2026-09-24 13:50 — One search, in the top bar

The top bar's field and the Search page did the same thing. The Search entry is
gone from the sidebar; typing in the top bar now opens the results and updates
them as you type. The query is kept in the address, so Back returns to where you
were in one step, and Forward brings the search back.

---

## 1.4.2 — 2026-09-23

### 2026-09-23 22:37 — A new app icon

The K is now engraved in a grey tile and lit from inside, blue through violet
to amber. It replaces the cut-out chrome K everywhere: the browser tab, the
installed-app icons, the Apple touch icon, the sidebar, the sign-in screen and
the top of the README. It is still one image for both themes.

Each icon is cut from the same artwork to suit where it is shown:

- **Favicon, sidebar, sign-in, and the regular app icons** show the tile with
  its own rounded corners and a transparent background.
- **The Apple touch icon** fills the whole square. iOS rounds the corners
  itself, to almost the same radius as the tile, so the tile's edge is
  carried out into the corners for iOS to trim.
- **The maskable icon** (Android home screens) scales the K down to sit
  inside the circle Android always keeps, and extends the tile's grey out to
  the edges. The launcher can crop it to a circle, a squircle or a teardrop
  without touching the letter.

`logo-light.png` is now `logo.png`. The README screenshots were retaken, since
the sidebar and sign-in screen show the icon.

---

## 1.4.1 — 2026-09-23

### 2026-09-23 11:23 — Pointing to the Android app

**[Kultr for Android](https://github.com/evropiani/Kultr_Android)** is out, and
the README now says so: a link at the top beside the demo, and the *Phones*
section leads with it and its latest release. That section, and MOBILE.md, used
to say native apps were only planned; that is now true of iOS alone.

Documentation only; the app itself is unchanged.

### 2026-09-23 10:11 — Moving to web.kultr.cc, and a splash that says why

The demo moved to a custom domain, **<https://web.kultr.cc/>**, and came up as
nothing but a pulsing “KULTR”.

Nothing was wrong with the app. A build bakes in the path it will be served
from, and the one live at the time had been made for
`evropiani.github.io/Kultr/`. On the new domain the site lives at `/`, so the
page asked for `/Kultr/assets/…`, got GitHub's 404 page back, and the browser —
rightly — refused to run a web page as a script. Changing the domain in the
Pages settings does not start a build, so nothing noticed. Re-running the
deploy was the whole fix: the workflow asks GitHub where the site lives and
this time was told `/`.

So that this is never a mystery again:

- **The page diagnoses it in a fraction of a second.** A file of its own
  failing to load is now caught as it happens, rather than after an
  eight-second wait. If the path the build expects does not match the address
  it is being served from, it says exactly that, names both, and says to re-run
  the deploy. Checked against every shape it can be served in; it never fires
  on a healthy one.
- **Documented** in INSTALL.md (a new *Custom domains* section) and
  TROUBLESHOOTING.md, including the two side effects of moving address: local
  data stays with the old one, and CORS rules that named the old origin stop
  matching.
- **Links updated** — README, FAQ and the CORS examples now use the new
  address. CORS.md calls out that `https://evropiani.github.io` no longer
  matches, since anyone who allowed it on their server needs to change it.

Also corrects INSTALL.md, which still said the deploy *fails* when Pages is
set to a branch; it warns and wins the race instead, as of 1.2.1.

---

## 1.4.0 — 2026-09-22

### 2026-09-22 15:36 — Settings grouped by what you are actually doing

**Player is gone.** Its two settings had nothing to do with each other: *Show
lyrics tab* now sits directly under *Playhead* in Appearance, and *Keyboard
shortcuts* under *Built with* in About, which is where you go looking for a
reference anyway.

**Crossfade is now Playback**, and has gained *Resume where you left off* and
*Scrobble plays* from Audio — neither was about sound, both are about what
happens when you play something. Audio is left doing one job: loudness, and
what Kultr asks the server to send.

**Reset Kultr moved out of Servers**, where it was buried under the server
list, into **Backup and reset** — directly below the export, which is what you
want to run first.

**Appearance is ordered in runs** instead of the order things were added:
frame (theme, blur, corners, motion), then colour, then panel surfaces, then
list density, then the player's own chrome.

Section order is now roughly how often each is touched: Appearance, Home page,
Playback, InjeKt, Audio, Equaliser, Offline, Servers, Custom CSS, Backup and
reset, About.

### 2026-09-22 15:36 — Track shelves run in two columns

*Played the most*, *Something else* and *Jump back in* were a single column of
ten, which is a lot of scrolling for a glance. They are now five and five,
side by side, stacking back to one column below 1080px.

The album column went with the change — half the width has no room for it —
and so did the artist column that used to replace it, since the artist is
already named under the song title. What is left is the title, the artist
beneath it, the heart and the length.

---

## 1.3.0 — 2026-09-22

### 2026-09-22 15:08 — Settings is a list you can skim

Every section collapses. The page shows its headings and descriptions, and you
open the one you want with the arrow on the right. What is open is remembered,
and the body of a closed section is not rendered at all rather than hidden.

The order now follows how often things get touched: **Appearance, Home page,
Crossfade, InjeKt, Audio, Equaliser, Offline, Player, Custom CSS, Backup,
Servers, About**. *Interface* is now *Player*, which is what it was always
about.

### 2026-09-22 15:08 — Shelves fill the row at every grid size

A shelf always showed twelve cards. Twelve fills the row at the large size and
leaves a ragged gap at the other two, so it is now **12 large, 16 medium, 20
small**.

### 2026-09-22 15:08 — The pen edits the server, not just its name

It used to open a browser prompt that could only rename. It now opens a proper
dialog with the name, the **server address**, the **username**, the
**password** and the plain-password switch.

The stored password is never rendered back into the page — the box starts
empty and leaving it that way keeps the existing one. Changing the address or
the username makes this a different account, so the dialog says so before you
save, and saving reconnects if it is the server you are on.

### 2026-09-22 15:08 — Exporting your servers, if you ask

A second button beside **Export**: *Export with servers*. It asks first, and
says plainly that the file names where your music lives and should not be
shared.

**Usernames and passwords are never in it** — not just passwords. The list is
rebuilt field by field from the label, the address and the auth mode, so a
profile growing a new property later cannot start leaking into exports by
accident, and anything credential-shaped in a file being imported is ignored
rather than trusted. Imported servers arrive needing a username and password,
which the new dialog is how you supply.

### 2026-09-22 15:08 — The Discord link has the Discord mark

It was a generic speech bubble.

---

## 1.2.1 — 2026-09-22

### 2026-09-22 14:44 — Discord handle corrected

It was `@evropioani` in the About section and twice in the README. The link
behind it was always right; only the text was wrong.

### 2026-09-22 14:27 — The splash that never goes away, explained

The live site got stuck on a pulsing “KULTR” again. The app was not at fault:
every build, the service-worker upgrade path and the settings migration were
checked against a real library and booted cleanly.

The cause is a repository setting. **Pages is still set to “Deploy from a
branch”**, which means GitHub runs its own Jekyll build of the repository on
every push *as well as* the deploy workflow — two publishers, one site,
whichever finishes last wins. On the 1.1.0 push the workflow landed five
seconds after Jekyll and the site was fine. On the 1.2.0 push Jekyll landed
eight seconds after the workflow, so the published site became the repository
verbatim: an `index.html` asking for `/src/main.tsx`, which no browser can run.
Nothing ever mounts, so nothing ever removes the splash.

That coin flip has been there since the beginning; it has simply been landing
the right way up.

The fix is one setting — **Settings → Pages → Build and deployment → Source →
GitHub Actions** — which also stops the Jekyll build running at all. Until
that is changed, no push can be relied on to publish.

Three changes here so this can never be mysterious again:

- **The splash explains itself immediately.** The unbuilt-source case is
  visible the moment the document is parsed, so there is nothing to wait for.
  It used to pulse for eight seconds first, which is exactly long enough to
  look like a boot loop and not long enough for anyone to wait.
- **The deploy wins the race on purpose.** It tries to switch the setting
  itself first; `GITHUB_TOKEN` turns out to be allowed to *create* a Pages site
  but not to re-point an existing one, so that returns 403 and the workflow
  says so. It then waits for GitHub's Jekyll build of the same commit to
  finish before publishing, which makes this deploy the last word every time
  instead of most times. Once the source is switched by hand the Jekyll build
  stops running at all and the wait finds nothing.
- **Documented** in INSTALL.md and TROUBLESHOOTING.md, including the
  works-then-breaks symptom, which is the confusing part.

---

## 1.2.0 — 2026-09-22

A home page you choose the contents of, casting, custom CSS, and four fixes.

### 2026-09-22 13:50 — A home page you choose

- Fifteen shelves are available — most played, random, favourite and recently
  added, across tracks, albums, artists, playlists and internet radio — and
  **Settings → Home page** switches each one on or off and puts them in
  whatever order you like.
- Out of the box: most played tracks, most played albums, some random tracks,
  most played artists.
- A shelf with nothing to put in it is skipped rather than shown empty, so
  switching one on may change nothing until there is something to fill it.
- Artists and playlists have no play count of their own in Subsonic, so those
  two are worked out by adding up the play counts of the tracks underneath
  them. Playlists need their contents synced for this.
- Internet radio stations can be hearted. Subsonic has no notion of a
  favourite station, so this one is local to Kultr and travels with a settings
  export rather than to other clients.

### 2026-09-22 13:50 — The crossfade marker no longer escapes the bar

The shaded region showing where the next track begins was drawn from the last
transition plan, whatever track that plan was made for. Once playback moved on,
its positions were being measured against a different track's length — so on a
shorter one the marker landed past the end of the bar, as a stray mark beside
the time. Clicking it still counted as a click on the bar, which read as "seek
to the very end", and the track jumped.

A plan is now stored with the track it was built from and only drawn against
that track, the region is clamped to the bar regardless, and a press that is
not on the bar is ignored instead of being clamped into one.

### 2026-09-22 13:50 — The full player's controls are centred

Adding the favourite button to the transport had quietly pushed the play button
off-centre: with six controls in a row, the third one is not the middle.
The row is now three columns — side, play, side — so the play button sits on
the centre line however many controls flank it.

### 2026-09-22 13:50 — Casting

The player bar and the full player have a cast button: Chromecast and other
receivers through the Remote Playback API in Chromium, AirPlay in Safari. It
does not appear at all in browsers that have neither.

The receiver fetches the stream itself, so it needs to be able to reach your
Navidrome, and casting bypasses Web Audio, so the equaliser, crossfade and
InjeKt do not apply to it. Both are limits of the platform.

### 2026-09-22 13:50 — Accent borders, opacity, and custom CSS

- **Panel borders** can take the accent colour, so the outline of every panel
  and card moves with the artwork too, with an opacity slider of its own.
- **Panel opacity** decides how much of the background shows through the glass,
  from 20% to 200% of the theme's own value.
- **Settings → Custom CSS** takes a stylesheet of your own and applies it last,
  so it overrides everything else.

### 2026-09-22 13:50 — Removed: the visualizer

It did not earn its place. The tab, its setting and its canvas are gone. The
analyser node behind it stays, because it is what detects a silent Web Audio
graph and triggers the fallback to compatibility mode.

### 2026-09-22 13:50 — One logo, not two

The neon variant is gone. The chrome mark reads on light and dark alike, so it
is now used for both themes, for the favicon and for every app icon — which
also means there is no second image to load and nothing to swap when the theme
changes.

---

## 1.1.0 — 2026-09-22

Tempo that meets in the middle, a real logo, a lot more control over how
Kultr looks, and a top bar that fits on a phone.

### 2026-09-22 09:45 — Version, changelog and screenshots

- Bumped to **1.1.0**. Enough arrived in this round — a new InjeKt
  behaviour, settings backup, five playhead designs, named servers — that
  a patch number would have undersold it.
- Started this changelog. Everything before today is collected under
  **1.0.0** below as the first release.
- Added screenshots to the README, captured from the real app running
  against a mock Navidrome rather than mocked up by hand.

### 2026-09-22 09:37 — Mobile: the top bar no longer runs off the edge

- At 390px the bar was trying to hold a menu button, back and forward, a
  search field, a full-width **Check for updates** pill and two icon
  buttons. The theme and server buttons fell off the right-hand side.
- Back and forward now go away on a phone, where the system's own gestures
  do the same job, and the flexible spacer goes with them.
- **Check for updates** keeps its icon and drops its label on a phone —
  except while a sync is running, when the percentage is the only sign of
  progress.
- Page actions stretch to fill the row instead of wrapping awkwardly.
- Verified at 390×844 in Chromium: nothing is clipped and the document has
  no horizontal scroll.

### 2026-09-22 09:31 — More ways to make Kultr look like yours

- **Accent colour** is no longer an either/or with *Colour from artwork*.
  It has its own row in both modes, and a new **How much of your colour**
  slider lays your accent over the album's at an opacity you choose. At 0%
  the artwork decides, at 100% you do, and in between the interface still
  moves with the music while staying recognisably yours.
- **Five new playhead designs** beside the plain one — Glow, Pulse, Wave,
  Comet and Equalizer — each animated, each previewing itself live in the
  picker. They are pure CSS over the elements the paint loop already
  writes to, so none of them costs anything at runtime, and they all stop
  moving under *Reduce motion*.
- **Clicking the time in the player** switches between elapsed and
  remaining, and the choice sticks. There is a switch for it in Settings
  too.
- **Corners** are adjustable: sharp, soft or round.
- Removed the CSS for the old text "K" marks, which nothing rendered any
  more.

### 2026-09-22 09:27 — Named servers, and a settings backup

- Servers can be **given a name when you add them**, not only renamed
  afterwards. "Living room" reads better than `music.example.com:4533` in
  the sidebar and the switcher. Leave it empty and the address is used, as
  before.
- **Settings → Backup** exports everything on that page as a small JSON
  file, and imports it back.
  - Servers, usernames and passwords are **never** in the file. They live
    in a different store, and the exporter works from a list of preference
    keys rather than from whatever happens to be in state, so there is
    nothing to leak even if the shape changes later.
  - Device-specific things — the download folder, whether you have been
    asked where downloads go — stay behind too, since restoring them on
    another machine is wrong.
  - Import validates key by key against the real defaults. Unknown keys,
    wrong types, `NaN` and anything credential-shaped are reported and
    dropped rather than trusted.

### 2026-09-22 09:25 — InjeKt meets the next track's tempo instead of dragging it

- A beat-match used to put the **entire** tempo difference on the incoming
  track: mixing 124 into 126 meant the new track played 1.6% slow for its
  first half-minute, which is exactly the part you listen to hardest.
- Now **both decks move**. The planner picks a meeting tempo — the
  geometric mean of the two, since tempo is a ratio — and the track
  already playing drifts into it over eight of its own bars *before* the
  blend begins, so by the time the next one appears they are locked.
- Each side moves half as far, so the stretch is half as audible, and
  pairs previously rejected as too far apart now match: the limit applies
  per deck, so an 8% limit covers roughly a 16% gap.
- The share is adjustable — **Settings → InjeKt → Tempo share**. At 0% the
  behaviour is exactly what it was before.
- The ramp is tracked in the outgoing track's own timeline rather than on
  the clock, so slowing the deck down does not also slow the ramp down,
  and it always lands on the bar where the blend starts.

### 2026-09-22 09:23 — The K becomes a real mark

- The plain "K" text in the sidebar, on the login screen and on the error
  screen is now the actual logo: a chrome K for light themes and a neon
  one for dark, both cut out with no background of their own.
- Both images are always in the DOM and CSS picks which is visible, so
  switching theme never shows a missing or half-loaded image.
- App icons, the favicon and the Apple touch icon are regenerated from the
  same artwork. The maskable and Apple icons keep a solid backdrop,
  because the OS composites those onto a shape.

---

## 1.0.0 — 2026-09-21

**First release.** Everything up to and including 21 September: the
Navidrome client itself, library sync, crossfade, InjeKt, offline
downloads, multiple servers, selection and drag-and-drop, the install
guides and the GitHub Pages deployment.
