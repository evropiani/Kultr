#!/usr/bin/env python3
"""
Kultr's demo music library, for screenshots: fictional artists, albums and
songs, with music and covers made by this script, so everything in the
pictures is ours to show. Same output every run.

    python3 scripts/demo/library.py <folder>

Needs numpy, soundfile (with MP3), mutagen and Pillow. Writes
<folder>/<artist>/<album>/<nn> <title>.mp3 plus cover.jpg in each album.
"""
import io
import math
import os
import random
import sys

import numpy as np
import soundfile as sf
from mutagen.id3 import APIC, ID3, TALB, TCON, TDRC, TIT2, TPE1, TPE2, TPOS, TRCK, USLT
from PIL import Image, ImageDraw

RATE = 44100

# Artist, album, year, genre, cover colours (sky, sun, stripe), songs.
ALBUMS = [
    ("Signal Drift", "Carrier Wave", 2024, "Electronic", ("#ff7a3d", "#262a3f", "#ffb07a"),
     ["Carrier", "Handshake", "Static Bloom", "Night Bus", "Afterglow"]),
    ("Signal Drift", "Quartz", 2022, "Electronic", ("#7a12c4", "#ff2f92", "#ff2f92"),
     ["Quartz II", "Prism", "Low Tide Radio", "Glasshouse"]),
    ("Kestrel Park", "Cascade", 2017, "Indie", ("#2f5d66", "#e6a33d", "#e6a33d"),
     ["Cascade", "Sunday Engines", "Paper Planes", "Long Way Round"]),
    ("Kestrel Park", "Open Hours", 2020, "Indie", ("#5f9e4a", "#f1e6c8", "#f1e6c8"),
     ["Late Shift", "Open Hours", "Corner Store", "Streetlight"]),
    ("Marisol Vane", "Field Recordings", 2018, "Folk", ("#b8692a", "#e0a463", "#e0a463"),
     ["Field Recordings", "Hollow Oak", "Rain on Tin", "Kindling"]),
    ("Marisol Vane", "Paper Suns", 2022, "Folk", ("#f2a76b", "#fff6dc", "#fff6dc"),
     ["Paper Suns", "Small Hours", "The Orchard"]),
    ("Nocturne Machine", "Low Orbit", 2023, "Synthwave", ("#0b1430", "#5ec2c0", "#5ec2c0"),
     ["Low Orbit", "Sodium Lights", "Re-entry", "Telemetry"]),
    ("Nocturne Machine", "Midnight Transit", 2021, "Synthwave", ("#1d2e55", "#e8414f", "#e8414f"),
     ["Midnight Transit", "Neon Commute", "Last Train"]),
    ("Lumen Atlas", "Northern Glass", 2025, "Ambient", ("#8ec9e8", "#06304a", "#06304a"),
     ["Aurora", "Meridian", "Polar Light", "Drift Ice"]),
    ("The Glass Harbour", "Salt and Static", 2019, "Rock", ("#e8c766", "#264653", "#264653"),
     ["Salt and Static", "Lighthouse", "Undertow", "Harbour Lights"]),
]

# Tempo, swing of the drums, how loud each part is: kick, hats, bass, pad, lead.
STYLE = {
    "Electronic": (124, (1.0, 0.5, 0.8, 0.5, 0.5)),
    "Indie": (112, (0.8, 0.5, 0.7, 0.6, 0.6)),
    "Folk": (92, (0.3, 0.2, 0.5, 0.8, 0.7)),
    "Synthwave": (104, (0.9, 0.5, 0.9, 0.8, 0.6)),
    "Ambient": (80, (0.0, 0.1, 0.4, 1.0, 0.4)),
    "Rock": (128, (1.0, 0.7, 0.9, 0.5, 0.7)),
}

LYRICS = {
    "Aurora": [
        "Green over the water, slow as a breath",
        "the sky keeps a lantern for the ones who are left",
        "I count every colour, I give them a name",
        "and none of them stay, and none come again",
    ],
    "Late Shift": [
        "Keys on the counter, the radio low",
        "one more hour and then we can go",
        "the street is a river of orange and blue",
        "and every last bus is still waiting for you",
    ],
}


def note(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def env(length, attack, release):
    e = np.ones(length)
    a, r = min(attack, length), min(release, length)
    if a:
        e[:a] = np.linspace(0, 1, a)
    if r:
        e[-r:] *= np.linspace(1, 0, r)
    return e


def track_audio(seed, genre, seconds):
    rng = random.Random(seed)
    bpm, (k, h, b, p, l) = STYLE[genre]
    bpm += rng.choice([-4, -2, 0, 2, 4])
    beat = int(RATE * 60 / bpm)
    bar = beat * 4
    root = rng.choice([45, 47, 48, 50, 52, 53, 55])  # A2 .. G3
    minor = rng.random() < 0.6
    third = 3 if minor else 4
    progression = rng.choice([[0, 5, 3, 4], [0, 3, 5, 4], [0, 4, 5, 3], [0, 5, 4, 0]])
    scale = [0, 2, third, 5, 7, 8 if minor else 9, 10 if minor else 11]
    t = np.arange(bar) / RATE

    # Four bars that repeat, with the melody changing every eight bars.
    loop = np.zeros((bar * 4, 2))
    for i, degree in enumerate(progression):
        start = i * bar
        chord_root = root + scale[degree % 7]
        # Pad: three soft detuned saws through a gentle low-pass.
        pad = np.zeros(bar)
        for interval in (0, third if degree in (0, 3) else 3, 7):
            f = note(chord_root + 12 + interval)
            for d in (-0.15, 0.15):
                pad += np.sin(2 * np.pi * f * (1 + d / 100) * t) + 0.3 * np.sin(4 * np.pi * f * t)
        pad *= env(bar, int(0.3 * beat), int(0.5 * beat)) * 0.06 * p
        # Bass: root on each beat.
        bass = np.zeros(bar)
        for j in range(4):
            seg = np.arange(beat) / RATE
            tone = np.sin(2 * np.pi * note(chord_root - 12) * seg) * np.exp(-seg * 3)
            bass[j * beat:(j + 1) * beat] = tone
        bass *= 0.35 * b
        loop[start:start + bar, 0] += pad + bass
        loop[start:start + bar, 1] += pad * 0.9 + bass

    def drums(length):
        out = np.zeros(length)
        seg = np.arange(int(0.25 * RATE)) / RATE
        kick = np.sin(2 * np.pi * (50 + 90 * np.exp(-seg * 30)) * seg) * np.exp(-seg * 12)
        noise = np.random.default_rng(seed).standard_normal(int(0.06 * RATE))
        hat = noise * np.exp(-np.arange(len(noise)) / RATE * 70)
        for pos in range(0, length, beat):
            out[pos:pos + len(kick)] += kick[: max(0, min(len(kick), length - pos))] * k
        for pos in range(beat // 2, length, beat):
            out[pos:pos + len(hat)] += hat[: max(0, min(len(hat), length - pos))] * 0.25 * h
        return out

    total = int(seconds * RATE)
    reps = total // len(loop) + 1
    music = np.tile(loop, (reps, 1))[:total]
    d = drums(len(loop))
    drum_track = np.tile(d, reps)[:total]
    # No drums in the first and last eight bars: an intro and an outro.
    quiet = min(8 * bar, total // 4)
    drum_track[:quiet] = 0
    drum_track[-quiet:] = 0
    music[:, 0] += drum_track
    music[:, 1] += drum_track

    # Lead: a phrase of eighth notes from the scale, new every eight bars.
    eighth = beat // 2
    seg = np.arange(eighth) / RATE
    for phrase_start in range(quiet, total - quiet, 8 * bar):
        phrase = [rng.choice(scale) + rng.choice([12, 24]) for _ in range(8)]
        for n in range(64):
            pos = phrase_start + n * eighth
            if pos + eighth > total - quiet or rng.random() < 0.35:
                continue
            f = note(root + phrase[n % 8])
            tone = (np.sin(2 * np.pi * f * seg) + 0.2 * np.sin(6 * np.pi * f * seg)) * np.exp(-seg * 6)
            music[pos:pos + eighth, 0] += tone * 0.08 * l
            music[pos:pos + eighth, 1] += tone * 0.06 * l

    fade = int(3 * RATE)
    music[:fade] *= np.linspace(0, 1, fade)[:, None]
    music[-fade:] *= np.linspace(1, 0, fade)[:, None]
    peak = np.max(np.abs(music)) or 1
    return (music / peak * 0.85).astype(np.float32)


def cover(colours, seed):
    """A sun over a band of horizon, in the album's colours."""
    sky, sun, band = colours
    size = 1000
    img = Image.new("RGB", (size, size), sky)
    draw = ImageDraw.Draw(img)
    rng = random.Random(seed)
    r = rng.randint(240, 300)
    cx, cy = size // 2, rng.randint(430, 500)
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=sun)
    y = cy + rng.randint(30, 110)
    if band == sun:
        band = sky
    draw.rectangle((0, y, size, y + rng.randint(44, 70)), fill=band)
    out = io.BytesIO()
    img.save(out, "JPEG", quality=88)
    return out.getvalue()


def artist_picture(colours, seed):
    """Soft rings growing out of a sun, in the colours of the artist's first album."""
    sky, sun, _ = colours
    size = 800
    img = Image.new("RGB", (size, size), sky)
    draw = ImageDraw.Draw(img)
    rng = random.Random(1000 + seed)
    cx, cy = rng.randint(340, 460), rng.randint(340, 460)
    a, b = Image.new("RGB", (1, 1), sky).getpixel((0, 0)), Image.new("RGB", (1, 1), sun).getpixel((0, 0))
    for r, mix in [(380, 0.25), (270, 0.5), (170, 0.75), (90, 1.0)]:
        fill = tuple(round(x + (y - x) * mix) for x, y in zip(a, b))
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=fill)
    out = io.BytesIO()
    img.save(out, "JPEG", quality=88)
    return out.getvalue()


def main(folder):
    for index, (artist, album, year, genre, colours, songs) in enumerate(ALBUMS):
        where = os.path.join(folder, artist, album)
        os.makedirs(where, exist_ok=True)
        # Navidrome shows artist.jpg from the artist's folder.
        picture = os.path.join(folder, artist, "artist.jpg")
        if not os.path.exists(picture):
            with open(picture, "wb") as f:
                f.write(artist_picture(colours, index))
        art = cover(colours, index)
        with open(os.path.join(where, "cover.jpg"), "wb") as f:
            f.write(art)
        for n, title in enumerate(songs, 1):
            seed = index * 100 + n
            seconds = random.Random(seed).randint(150, 290)
            path = os.path.join(where, f"{n:02d} {title}.mp3")
            sf.write(path, track_audio(seed, genre, seconds), RATE, format="MP3", subtype="MPEG_LAYER_III",
                     compression_level=0.4, bitrate_mode="CONSTANT")  # 192 kbps
            tags = ID3()
            tags.add(TIT2(encoding=3, text=title))
            tags.add(TPE1(encoding=3, text=artist))
            tags.add(TPE2(encoding=3, text=artist))
            tags.add(TALB(encoding=3, text=album))
            tags.add(TDRC(encoding=3, text=str(year)))
            tags.add(TCON(encoding=3, text=genre))
            tags.add(TRCK(encoding=3, text=f"{n}/{len(songs)}"))
            tags.add(TPOS(encoding=3, text="1/1"))
            tags.add(APIC(encoding=3, mime="image/jpeg", type=3, desc="Cover", data=art))
            if title in LYRICS:
                lines = LYRICS[title]
                step = seconds / (len(lines) + 2)
                lrc = "\n".join(f"[{int((i + 1) * step) // 60:02d}:{(i + 1) * step % 60:05.2f}]{line}" for i, line in enumerate(lines))
                tags.add(USLT(encoding=3, lang="eng", desc="", text=lrc))
            tags.save(path, v2_version=4)
            print(f"{artist} / {album} / {n:02d} {title} ({seconds // 60}:{seconds % 60:02d})")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
