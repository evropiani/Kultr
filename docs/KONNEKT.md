# Konnekt

Play music on one of your devices and control it from another: the computer
by the speakers plays, the phone on the sofa skips, seeks, changes the volume
and the queue. It works between Kultr in the browser, on Windows and Linux,
on the iPhone and on Android, at home or away. It also plays your music on
somebody else's device, and theirs on yours, with a code. Up to 1.21 it was
called "Play on device".

- [Using it](#using-it)
- [Shared devices](#shared-devices)
- [Signing in with a code](#signing-in-with-a-code)
- [What it can't do](#what-it-cant-do)
- [Privacy](#privacy)
- [How it works](#how-it-works) (for the curious, and for building an app
  that takes part)

## Using it

1. Click the Konnekt button (in the top bar, next to the volume, or in the
   full player) and turn the switch on. Do the same on your other devices. It
   is off until you do, and the same switch turns it off again.
2. Devices signed in to the **same Navidrome account** find each other. The
   first one is linked at once; every further one asks, and a linked device
   shows **Allow this device?** with a number. Allow it when both show the
   same number, then say yes on the new one, which asks **Did you just allow
   this device?** That is needed once per device.
3. **Without the same account** (another account, or music on the computer or
   phone itself), link with a code: **Link a device of yours** on one device,
   **Enter a code** on the other.

Then open the list and pick a device. What plays here carries on there from
the same second, with the same queue, and this Kultr becomes its remote
control. If nothing plays here but music is on over there, picking the device
just gives you the controls. Pick **This device** to bring the music back.

The device that plays does so by itself, with its own InjeKt, equaliser and
downloads. The remote control can be closed; the music goes on.

**Volume.** The slider changes the other device's own volume, as its volume
keys do: on Windows, Linux and Android, and on the iPhone where iOS lets
Kultr. A browser can only change the volume of Kultr itself, and so does
Kultr anywhere else the system doesn't allow more.

**Settings → Konnekt** has the device's name, the list of linked
devices with a button to remove each, and the switch.

## Shared devices

For a device that isn't yours: a friend's phone, or the computer at a party.
It needs Kultr, but no server, no login and not the same network.

1. On one of the two, open Konnekt and choose **Show a code**. It is a QR
   code and eight letters, for one device, for ten minutes, while it stays
   on the screen.
2. On the other one, scan it or choose **Enter a code**. A phone's camera
   opens Kultr in the browser with it; Kultr's own scanner is under Konnekt
   on the iPhone and on Android. On a device without a server, **Enter a
   code** is also on the sign-in page.

The two then stand in each other's list under **Shared devices**. Pick the
other one and your music plays there, from here; the other person can do the
same with theirs.

The connection ends when either of you taps the **✕** beside the name, turns
Konnekt off, or closes Kultr, and when the two have lost each other for a
minute. Connecting again takes a new code. A phone that is put away stays
connected for up to twelve hours, as long as the other device is there.

The music gets there in one of two ways, by itself:

- **From your server**, through share links that work without a login. Kultr
  makes them for the songs in the queue, they are good for a day, and it
  deletes them when the connection ends. This needs Navidrome with sharing
  turned on, as it is in current versions (`ND_ENABLESHARING=true` in older
  ones), and a server the other device can reach.
- **Straight from your device** when that doesn't work, and for songs that are
  only on your device. Some networks (many mobile ones, and companies') don't
  let two devices reach each other: when neither way works, Kultr says so.

## Signing in with a code

A new device of yours doesn't need the server's address and your password
typed in again, if you are signed in somewhere else:

1. On the new device's sign-in page, choose **Signed in on another device? Use
   a code**. It shows a QR code and ten letters, for one device, for ten
   minutes, while they stay on the screen.
2. In a Kultr that is signed in, open Konnekt, choose **Enter a code** and
   scan or type it. Konnekt doesn't have to be on.
3. It asks **Sign in “…”?** with the new device's name. Say yes only if it is
   your own and you have it in front of you: it gets your login and stays
   signed in, like a device you typed the password on.

Both need this version or a newer one: Kultr 1.23 in the browser and on the
computer, 2.7 on the iPhone, 2.8 on Android.

## What it can't do

- **iPhone:** it can be picked while Kultr is open or playing. Shortly after
  the music stops in the background, iOS puts the app to sleep.
- **Android:** the same, but it stays reachable for about ten minutes after a
  pause.
- **Browser:** the tab has to be open, and clicked once, before a browser
  lets it make a sound. The desktop app needs no click.
- **Songs that are only on one device** can't play on another one of yours.
  Between devices of one Navidrome account every song works; otherwise Kultr
  looks for the same title and artist and leaves out what isn't there. With
  shared devices they do play.
- **Shared devices** can't edit, download or favourite each other's songs, and
  what they play counts nowhere.
- A page open over plain `http://` can't take part, because browsers only
  allow encryption over HTTPS (or on `localhost`).

## Privacy

Your devices can't reach each other directly, so a small
[messenger](../relay) at Cloudflare, run for all Kultr users, passes their
messages on. They are encrypted on your device with a key the messenger never
has. It sees that devices connect, when, and from which internet address,
and how long the messages are. It stores nothing and logs nothing.

Your music never goes through it. Each of your devices plays from your server
or its own files as always. Your server's address, user name and password go
through it in one case only, when you sign a new device in with a code and say
yes to it. They are then locked with a key that only the two devices have, on
top of the encryption everything has.

**A shared device** sees what plays on yours and can control it, and yours can
do the same there. It gets no login. It can only ask for the songs it was
sent or shown, and learns your server's address from the share links. When the music goes
straight from device to device, the two see each other's internet address, and
to find a way to each other they ask a server of Cloudflare's
(`stun.cloudflare.com`) which addresses they have. That connection is
encrypted too. After it has ended, neither device keeps anything of it.

Everyone you allow can see what your devices play and control them, so allow
only your own. Someone who knows your Navidrome login, or administers the
server, can make a device ask, but not let it in, and can't make the numbers
match. They can also change the hidden playlist the devices find each other
through, so that yours ask in a group of theirs. That is why a new device asks
whether it was you who allowed it: **say no if you didn't just press Allow**.

Removing a device gives the others a new key, so the removed one can't listen
any more. Devices that don't have Kultr open at that moment have to be
allowed once more; ones that were linked with a code need a new code, and
until then they are alone in the old group with the removed one. Kultr has to
reach your server for it: when it can't, nothing is removed.

---

## How it works

All of this is the same in the three apps.
[`tests/connect-vectors.json`](../tests/connect-vectors.json) has values every
app's tests have to arrive at. Base64url is without `=`. HKDF is
HKDF-SHA256 to 32 bytes with an empty salt unless one is given.

### The messenger

`wss://<messenger>/v1/room/<room>`, where a room is 43 letters of base64url.
Text messages, JSON:

| From | Message | Meaning |
|---|---|---|
| messenger | `{"you":"…","peers":["…"]}` | Connected. Your connection's name and the others'. |
| messenger | `{"joined":"…"}`, `{"left":"…"}` | Someone came or went. |
| messenger | `{"from":"…","m":"…"}` | A message from another connection. |
| app | `{"m":"…"}` | Pass this on to everyone else in the room. |
| app | `{"m":"…","to":"…"}` | To one connection. |
| app | `ping` | Answered with `pong`. Every 45 seconds; no answer within 10 means the connection is gone. |

At most 16 connections a room, 512 KB a message and 200 messages at once, with
3 a second coming back; at most 20 new connections a minute from one address.
Reconnect after 1 second, twice as long each time, up to 5 minutes.

### Keys

A **group** is the devices that are linked. It has a secret `S` (32 random
bytes) that only they know, and a link key `P` (32 random bytes) for asking
to be let in.

- room = base64url(HKDF(`S`, info `kultr/room/1`))
- message key = HKDF(`S`, info `kultr/messages/1`)
- link key = HKDF(`P`, info `kultr/link/1`)

A sealed message is the letter `g` (message key) or `l` (link key), then
base64url(nonce (12 bytes) ‖ AES-256-GCM ciphertext ‖ tag (16 bytes)). The
additional data is `g:<room>` or `l:<room>`. Inside is a JSON object with at
least:

- `k`: what kind of message it is,
- `s`: the sender's session, 9 random bytes as base64url, new for every
  connection,
- `n`: a number that goes up with every message of that session. A number
  that isn't higher than the last one from that session is ignored, and so is
  anything that can't be opened.

### Finding each other

**One Navidrome account.** An empty private playlist named `Kultr devices`
with the comment `kultr-link:1:<room>:<base64url(P)>`, owned by the user. If
there are several, the oldest counts. The apps leave playlists whose comment
starts with `kultr-link:` out of their lists.

- No such playlist: make a group (or use the one this device has) and write
  it; look again, and if an older one is there after all, delete this one.
- It names the room of this device's group: join.
- Otherwise: ask to be let in, in that room.

**A code**, for a device of one's own. 12 letters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`, shown as
`XXXX-XXXX-XXXX`. PBKDF2-SHA256(code without dashes, salt `kultr/code/1`,
300,000 rounds, 64 bytes): the first 32 bytes are the room (base64url), the
last 32 its `P`. The device that shows the code waits in that room for ten
minutes. A device linked by a code never looks at the playlist.

### Being let in

With the link key (`l`):

1. The asking device makes a P-256 key pair and 16 random bytes `r`, and
   works out its question `q` = base64url(SHA-256(`pub` ‖ `r`)), where `pub` is
   the public key (65 bytes, uncompressed). It sends `ask` `{id, name, os, q}`:
   `id` is the device's own, `os` one of `web`, `desktop`, `ios`, `android`.
2. Every device of the group answers `check` `{to, q, t, a}`, to that
   connection only. `t` is the time in steps of ten minutes (Unix seconds /
   600, rounded down) and `a` = base64url(HKDF(`S`, info `kultr/check/2`, salt
   `q` ‖ `t`)), with `q` as its 32 bytes and `t` as 8 bytes, big-endian. All
   devices of a group arrive at the same `a`, and nobody without `S` does.
3. The asking device takes the first `check` for its `q` and no other, and
   sends `ask` again, now `{id, name, os, q, pub, r, t}`. It repeats what it
   has got to on connecting and whenever someone joins; when the answer is
   older than nine minutes it begins anew with another key.
4. The others make sure that `q` comes from `pub` and `r` and that `t` is at
   most one step away from now, work out `a` themselves, and show **Allow this
   device?** Both sides show the same six digits: the first four bytes
   (big-endian) of SHA-256(`kultr/check/2` ‖ `q` ‖ `r` ‖ `a`), modulo 1,000,000.
5. `allow` `{to, q, pub, box}` or `deny` `{to, q}`. `pub` is the answering
   device's P-256 key made for this answer. The box is base64url(nonce ‖
   AES-256-GCM of `{"s": base64url(S), "p": base64url(P)}` ‖ tag) with
   additional data `allow:<id>` and the key HKDF(ECDH secret, salt asking
   `pub` ‖ answering `pub`, info `kultr/allow/1`).
6. The asking device only accepts an `S` that gives the `a` it was sent, and,
   when it asked through the playlist, one that leads to the room it asked in.
   When it asked through the playlist it then asks **Did you just allow this
   device?**, with the number, and joins only on yes.

Why in these steps: everyone who can read the playlist can take part in this
room. If the number came from the key alone, they could try keys until theirs
gives the same number. Like this they have to settle on a key before they learn
the number that comes with it, and only get to do that 30 times in ten minutes:
a device answers at most 30 different questions in that time. It shows at most
five requests, one for each connection, and forgets them when that connection
leaves. The playlist can also be pointed at someone else's group, and only the
person can tell that apart from their own, hence the last question.

Kultr up to 1.18 (iPhone 2.4, Android 2.5) sent `ask` with only a `pub`. That
isn't answered any more; devices that are linked already stay linked.

### In the group

With the message key (`g`):

- `hello` `{v: 1, id, name, os, pub, lib, ask?}`: on connecting, to everyone,
  with `ask: true`; whoever hears that answers with their own `hello` and
  `state`. `pub` is a P-256 key for this session. `lib` is `n` when the group
  was found through the Navidrome account: then song ids mean the same on
  both. A device that doesn't answer a `hello` within 2.5 seconds is asleep
  and leaves the list; if it was watching, it still hears of the queue until
  its connection is gone, because it may only be slow.
- `state` `{p, i, total, pos, dur, vol?, shuffle, karousel, repeat, src,
  song?}`: what the device is playing, sent to everyone when it changes. `p`
  is `playing`, `paused`, `loading` or `idle`; `i` the place in the queue of
  `total` songs; `pos` and `dur` milliseconds; `vol` 0 to 100, absent when it
  can't be changed; `repeat` `off`, `all` or `one`; `src` the queue's name;
  `song` absent or null when nothing is loaded.
- `watch` `{on}`: the sender shows this device's queue and wants to hear of
  changes to it. Said again after either of the two has reconnected.
- `queue` `{from, total, i, songs}`: the queue, or of one longer than 500 the
  500 songs around the current one, beginning at `from`.
- `cmd` `{to, c, do, …}`: an order. `to` is the receiving device's session
  and `c` a number for the answer. `do` is
  - `play`, `pause`, `next`, `previous`, `mix` (into the next song now),
    `shuffle`, `repeat` (one step on), `clear`
  - `seek` `{pos}`, `volume` `{vol}`
  - `jump` `{i, id}`, `remove` `{i, id}`, `move` `{i, id, dest}`: `id` is the
    song expected at `i`; if it isn't there any more, the nearest one with
    that id is meant
  - `add` `{songs, at}` with `at` `next` or `end`
  - `start` `{songs, i, src}`: play these, as if picked on that device
  - `load` `{songs, i, pos, play, src, repeat}`: take this queue over exactly
- `done` `{to, c, ok, missing?, why?}`: the answer. `missing` is how many
  songs the device doesn't have, `why` is `blocked` (a browser tab nobody has
  clicked), `missing` or `failed`.
- `removed` `{to}`: the device with this `id` was removed; it forgets the
  group and switches the feature off. The playlist names the new room before
  anyone is told, and if it can't be written, nobody is removed.
- `moved` `{to, pub, box}`: a device was removed and the group has a new `S`
  and `P`, boxed for the device `to` as in `allow`, with the `pub` of its
  `hello`.

A song is `{id, t, a?, al?, d?, c?, ai?, ri?, sf?, st?, k?}`: id, title,
artist, album, seconds, ids of the cover, album and artist, the file's
format, the address of a radio stream, and whether Karousel added it.
The ids in `state`, `queue` and orders about places in the queue are always
those of the device that plays, so a remote control with another library keeps
them next to its own.

Without the same account, a song is looked for by title and artist (upper and
lower case and extra spaces don't matter), the same album first, then the
closest length.

### Visits

A shared device is connected by a *visit*, which has nothing to do with the
group: a device can be in a group and on up to five visits at once, or on a
visit without a group.

**The code.** 8 letters from the same alphabet, shown as `XXXX-XXXX`. How many
letters a code has says which kind it is. PBKDF2-SHA256(code, salt
`kultr/visit-code/1`, 300,000 rounds, 64 bytes) gives the room and `P`, as
above. The QR code holds `https://evropiani.com/KultrWeb/#konnekt=<code>`; the
apps also open `kultr://konnekt/<code>`.

**Meeting.** With the link key (`l`) in that room:

1. Whoever typed the code sends `knock` `{id, name, os, pub}`, `pub` a new
   P-256 key, on connecting, whenever someone joins and every three seconds.
2. The device that shows it answers the first one with `welcome` `{to, id,
   name, os, pub}`, where `to` is the `pub` that knocked and `pub` a key of its
   own made for this code. It answers that `pub` again if it has to, and
   nobody else. The code is used up.
3. Both work out `S` = HKDF(ECDH secret, salt knocking `pub` ‖ showing `pub` ‖
   `P`, info `kultr/visit/1`). The visit's room and message key come from `S`
   as in a group, and its name is the first ten letters of the room.

So the code alone opens nothing afterwards, and the messenger can't be in
between without having had it.

**In the visit's room** the two talk as in a group (`hello` with an empty
`lib`, `state`, `watch`, `queue`, `cmd`, `done`), and a `hello` from any other
`id` than the one that was let in is ignored. In addition:

- `bye`: the visit is over, for both. Without it, it is over when the other
  device has been away for 60 seconds.
- `nap`: a phone says this before it lets its connection go in the background.
  The visit then lasts 12 hours without it.
- `cmd` with `do` `give`: play on the device that asks what plays here, by a
  `load` the other way. It is how **This device** brings somebody else's music
  over.
- `done` with `why` `unreachable`: the music can't be had there in either way.
- `art` `{id}` asks for the cover of one of the other device's songs, one at a
  time, and `pic` `{id, d?}` brings it: a JPEG of at most 320 pixels as
  base64url, or nothing.
- `rtc` `{to, c, o?}` and `{to, c, a?}`: the offer and the answer for a direct
  connection; see below. `to` is the session, `c` a number that names the
  attempt.

**Songs.** Ids belong to the library of the device that has the song. A song
without `v` is one of the sender's; with `v: true` it is one of the
receiver's, sent back to it. There is no `c` and `ri`; `ai` is only there so
that a cover is asked for once per album. `sf` is `alac` for Apple Lossless.
The receiver plays the sender's songs from there, by an id of its own
(`konnekt:<visit>:<id>`) that never counts for its own library.

**By address.** In `add`, `start` and `load`, `u` in a song is its address after
the order's `b`. It is a song in a Navidrome share: the sender calls
`createShare` with up to 100 songs and `expires` in 24 hours, reads
`<server>/share/<share id>/m3u`, and finds each song's address by the `id` in
its token (`/share/s/<token>`). Only http(s) addresses of that form are taken.
The receiver asks for the first two bytes and gives it four seconds; if that
fails, it doesn't try that server again for five minutes. The sender deletes
the shares when the visit is over, or the next time it reaches the server.

**Directly.** The device that wants to hear a song opens a WebRTC connection
with one data channel named `music`: `rtc` with its complete offer in `o`, answered with `a`
(all addresses are in it, there is no trickling). STUN server:
`stun:stun.cloudflare.com:3478`. On the channel it asks

- `{"r":1,"id":"…","from":0,"f":["mp3","flac"]}`: song `id` from byte `from`;
  `f` are the formats it plays, by the names of `sf`
- `{"r":1,"stop":true}`: no more of it

and the other one answers

- `{"r":1,"ok":true,"size":1234,"type":"audio/mpeg"}`, then binary messages,
  each the number `r` (4 bytes, big-endian) and up to 16 KB of the file, then
  `{"r":1,"end":true}`
- `{"r":1,"ok":false,"why":"missing"}` (or `failed`)

It only sends songs that were in one of its own messages on this visit. A song
in a format that isn't in `f` comes converted to MP3 by its server.

### Passing a login on

**The code.** 10 letters from the same alphabet, shown as `XXXXX-XXXXX`, on
the device that wants to be signed in. PBKDF2-SHA256(code, salt
`kultr/login-code/1`, 300,000 rounds, 64 bytes) gives the room and `P`, as
above. The QR code holds `kultr://login/<code>`. It is no web address, so a
phone's camera without Kultr has nowhere to take it.

With the link key (`l`) in that room:

1. Whoever typed the code sends `knock` and the device that shows it answers
   the first one with `welcome`, both exactly as for a visit. The code is used
   up.
2. The one that typed it asks its person, with the name from `welcome`. On yes
   it sends `login` `{to, box}`, on no `login` `{to}` without a box; `to` is
   the `pub` of the `welcome`. It repeats the box every three seconds until it
   is answered, for 45 seconds.
3. The box is base64url(nonce ‖ AES-256-GCM of the login ‖ tag) with additional
   data `login:<room>` and the key HKDF(ECDH secret, salt knocking `pub` ‖
   showing `pub` ‖ `P`, info `kultr/login/1`). The login is `{url, user, pass,
   auth?, name?}`: the server's address, `auth` `plain` when the server needs
   the password in plain form, and what the server is called there.
4. The new device signs in with it, once, and answers `used` `{to, ok}` with
   the `pub` that knocked.

Someone who saw the code could knock first, and would be sent nothing: the
login goes from the device that types, not to it. Someone who shows a code of
their own and gets it typed in would get the login. That is why it asks with
the device's name and says what it gives away.
