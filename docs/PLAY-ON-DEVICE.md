# Play on device

Play music on one of your devices and control it from another: the computer
by the speakers plays, the phone on the sofa skips, seeks, changes the volume
and the queue. It works between Kultr in the browser, on Windows and Linux,
on the iPhone and on Android, at home or away.

- [Using it](#using-it)
- [What it can't do](#what-it-cant-do)
- [Privacy](#privacy)
- [How it works](#how-it-works) (for the curious, and for building an app
  that takes part)

## Using it

1. Click the devices button next to the volume (or in the full player) and
   turn **Play on device** on. Do the same on your other devices. It is off
   until you do.
2. Devices signed in to the **same Navidrome account** find each other. The
   first one is linked at once; every further one asks, and a linked device
   shows **Allow this device?** with a number. Allow it when both show the
   same number, then say yes on the new one, which asks **Did you just allow
   this device?** That is needed once per device.
3. **Without the same account** (another account, or music on the computer or
   phone itself), link with a code: **Show a code** on one device, **Enter a
   code** on the other.

Then open the list and pick a device. What plays here carries on there from
the same second, with the same queue, and this Kultr becomes its remote
control. If nothing plays here but music is on over there, picking the device
just gives you the controls. Pick **This device** to bring the music back.

The device that plays does so by itself, with its own InjeKt, equaliser and
downloads. The remote control can be closed; the music goes on.

**Settings → Play on device** has the device's name, the list of linked
devices with a button to remove each, and the switch.

## What it can't do

- **iPhone:** it can be picked while Kultr is open or playing. Shortly after
  the music stops in the background, iOS puts the app to sleep.
- **Android:** the same, but it stays reachable for about ten minutes after a
  pause.
- **Browser:** the tab has to be open, and clicked once, before a browser
  lets it make a sound. The desktop app needs no click.
- **Songs that are only on one device** can't play on another. Between
  devices of one Navidrome account every song works; otherwise Kultr looks
  for the same title and artist and leaves out what isn't there.
- A page open over plain `http://` can't take part, because browsers only
  allow encryption over HTTPS (or on `localhost`).

## Privacy

Your devices can't reach each other directly, so a small
[messenger](../relay) at Cloudflare, run for all Kultr users, passes their
messages on. They are encrypted on your device with a key the messenger never
has. It sees that devices connect, when, and from which internet address,
and how long the messages are. It stores nothing and logs nothing.

Your music never goes through it, and neither does your server's address,
user name or password. Each device plays from your server or its own files as
always.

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

**A code.** 12 letters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`, shown as
`XXXX-XXXX-XXXX`. PBKDF2-SHA256(code without dashes, salt `kultr/code/1`,
300,000 rounds, 64 bytes): the first 32 bytes are the room (base64url), the
last 32 its `P`. The device that shows the code waits in that room for ten
minutes. A device linked by a code never looks at the playlist.

### Being let in

With the link key (`l`):

1. The asking device makes a P-256 key pair and 16 random bytes `r`, and
   works out its question `c` = base64url(SHA-256(`pub` ‖ `r`)), where `pub` is
   the public key (65 bytes, uncompressed). It sends `ask` `{id, name, os, c}`:
   `id` is the device's own, `os` one of `web`, `desktop`, `ios`, `android`.
2. Every device of the group answers `check` `{to, c, t, a}`, to that
   connection only. `t` is the time in steps of ten minutes (Unix seconds /
   600, rounded down) and `a` = base64url(HKDF(`S`, info `kultr/check/2`, salt
   `c` ‖ `t`)), with `c` as its 32 bytes and `t` as 8 bytes, big-endian. All
   devices of a group arrive at the same `a`, and nobody without `S` does.
3. The asking device takes the first `check` for its `c` and no other, and
   sends `ask` again, now `{id, name, os, c, pub, r, t}`. It repeats what it
   has got to on connecting and whenever someone joins; when the answer is
   older than nine minutes it begins anew with another key.
4. The others make sure that `c` comes from `pub` and `r` and that `t` is at
   most one step away from now, work out `a` themselves, and show **Allow this
   device?** Both sides show the same six digits: the first four bytes
   (big-endian) of SHA-256(`kultr/check/2` ‖ `c` ‖ `r` ‖ `a`), modulo 1,000,000.
5. `allow` `{to, c, pub, box}` or `deny` `{to, c}`. `pub` is the answering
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
