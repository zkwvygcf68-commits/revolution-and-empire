#!/usr/bin/env python3
"""Render original effects and verify/re-encode the reviewed music sources."""

import argparse
from array import array
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import hashlib
import json
import math
from pathlib import Path
import random
import shutil
import subprocess
import sys
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
AUDIO = ROOT / "assets/audio"
MANIFEST = AUDIO / "manifest.json"
RATE = 22050
SCENES = {
    "menu", "peace", "growth", "court", "tension", "war", "major-war",
    "revolution", "civil-war", "crisis", "victory", "defeat", "end",
}

# Resonant body, peak pitches in hertz, and decay in seconds.
MATERIAL = {
    "paper": (.15, (950, 1500), .033),
    "quill": (.32, (780, 2300), .052),
    "wood": (.58, (185, 330, 510), .065),
    "wax": (.38, (105, 310), .071),
    "bronze": (.79, (294, 471, 678), .28),
    "iron": (.50, (137, 370, 645), .15),
    "drum": (.72, (58, 102, 174), .19),
    "thunder": (.60, (37, 58, 93), .36),
    "rope": (.33, (124, 158, 273), .27),
    "hoof": (.68, (111, 239, 350), .115),
}
EFFECTS = {
    "press": ("wood", [0], 1.35), "expand": ("paper", [0, .055], .84),
    "page": ("paper", [0, .03, .072], .9), "notice": ("bronze", [0], 1.24),
    "warning": ("iron", [0, .15], .77), "failed": ("wood", [0, .15], .61),
    "confirm": ("wax", [0, .04], 1.33), "save": ("quill", [0, .10, .24], .8),
    "new-year": ("bronze", [0, .34], .87), "letter": ("paper", [0, .16, .20], .66),
    "treaty": ("wax", [0, .16], .81), "proposal": ("quill", [0, .065, .12], .98),
    "law": ("wood", [0, .19], .83), "ascension": ("bronze", [0, .22, .45], .72),
    "revolution": ("drum", [0, .14, .29, .65], .7), "coup": ("iron", [0, .095, .21], .65),
    "state-born": ("bronze", [0, .28, .57], 1), "declare-war": ("drum", [0, .19, .38], .78),
    "peace-treaty": ("bronze", [0, .25], .99), "build-start": ("wood", [0, .20, .32], 1.05),
    "build-end": ("iron", [0, .19, .40], 1.26), "trade": ("iron", [0, .054, .105], 1.65),
    "research": ("quill", [0, .15, .26], 1.3), "financial-crisis": ("drum", [0, .34], .57),
    "default": ("iron", [0, .28, .63], .53), "convoy": ("rope", [0, .31], .93),
    "unit": ("iron", [0, .025], 1.32), "march": ("hoof", [0, .15, .30], 1.27),
    "arrival": ("hoof", [0, .18], .83), "battle-start": ("drum", [0, .15, .33, .57], 1.22),
    "battle-end": ("drum", [0], .64), "victory": ("bronze", [0, .27, .49], 1.18),
    "defeat": ("drum", [0, .27], .52), "siege": ("thunder", [0, .47], .77),
    "artillery": ("thunder", [0, .22], 1.3), "cavalry": ("hoof", [0, .095, .23, .39, .51], 1.0),
    "military-drum": ("drum", [0, .105, .24, .41], 1.02), "sail": ("rope", [0, .29, .46], 1.34),
    "sea-battle": ("thunder", [0, .21, .68], .89), "return-port": ("rope", [0, .33], .73),
}

# Slow modulated textures, plus sparse locally synthesized foreground details.
AMBIENCE = {
    "court": (.16, .05, "paper", [2.2, 9.1, 15.2]),
    "market": (.37, .16, "wood", [.9, 3.7, 4.0, 11.7, 15.5]),
    "rural": (.33, .13, "paper", [1.4, 5.8, 12.1, 13.9]),
    "wind": (.63, .1, "paper", [3, 8.3, 16]),
    "rain": (.31, .46, "paper", [.3, .8, 3.1, 5.7, 6.2, 8.8, 11.2, 14.2, 15.4]),
    "harbor": (.49, .19, "rope", [1.7, 6.3, 7.9, 11.3, 14.1]),
    "waves": (.68, .27, "rope", [3.2, 11.7]),
    "sailing": (.55, .12, "rope", [1.9, 5.6, 7.8, 11.7, 15.3]),
    "carriage": (.37, .05, "hoof", [1.3, 2.2, 3.0, 6.4, 7.5, 8.2, 14, 15.2]),
    "horse": (.23, .06, "hoof", [.7, 1, 1.9, 5.3, 6.4, 10.1, 10.5, 11.1, 14.1]),
    "camp": (.25, .10, "drum", [2.2, 2.6, 9.8, 13.7]),
    "distant": (.36, .12, "thunder", [1.3, 5.9, 8.6, 10.9, 15.4]),
    "workshop": (.26, .10, "iron", [2.0, 2.2, 2.5, 6.4, 7.0, 12.8, 13.3]),
}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def command(args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def clip_info(path):
    ff = command(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_name",
                  "-of", "json", path], capture_output=True, text=True)
    info = json.loads(ff.stdout)
    assert info["streams"][0]["codec_name"] == "mp3", path
    return dict(format="mp3", bytes=path.stat().st_size, duration=round(float(info["format"]["duration"]), 3),
                sha256=sha(path))


def strike(buffer, rng, start, material, pitch, volume):
    body, modes, decay = MATERIAL[material]
    old = low = 0
    position = int(start * RATE)
    phases = [rng.random() * math.tau for _ in modes]
    for i in range(min(int(decay * 6 * RATE), len(buffer) - position)):
        t = i / RATE
        white = rng.uniform(-1, 1)
        low += .12 * (white - low)
        grit = low if material in ("thunder", "drum", "rope") else white - old * .72
        old = white
        resonance = sum(math.sin(math.tau * f * pitch * t + phase) * math.exp(-j * t * 8) /
                        (1 + .65 * j) for j, (f, phase) in enumerate(zip(modes, phases)))
        envelope = min(1, t / .008) * math.exp(-t / decay)
        buffer[position + i] += volume * envelope * (body * resonance * .45 + (1 - body) * grit)


def effect(id, recipe):
    material, starts, pitch = recipe
    buffer = [0.] * int((starts[-1] + MATERIAL[material][2] * 6 + .03) * RATE)
    rng = random.Random(id)
    for i, start in enumerate(starts):
        strike(buffer, rng, start, material, pitch * (1 + rng.uniform(-.045, .045)), .82 ** i)
    return buffer, .54 if material != "thunder" else .58


def ambience(id, recipe):
    deep, air, material, starts = recipe
    length = 18
    rng = random.Random(id)
    buffer = []
    pressure = bass = old = 0.
    for i in range((length + 1) * RATE):
        phase = (i / RATE) / length * math.tau
        white = rng.uniform(-1, 1)
        pressure += .023 * (white - pressure)
        bass += .003 * (pressure - bass)
        swell = .52 + .22 * math.sin(phase * 2) + .16 * math.sin(phase * 3 + .7)
        filter_air = pressure * .67 + (white - old) * (.18 if id == "rain" else .03)
        buffer.append(deep * (bass * 1.9 + pressure * .41) * swell + air * filter_air)
        old = white
    for start in starts:
        strike(buffer, rng, start, material, rng.uniform(.55, .88), .18 if id != "distant" else .24)
    # Join the tail to the beginning over one second for continuous loops.
    boundary = length * RATE
    for i in range(RATE):
        fraction = .5 - .5 * math.cos(math.pi * i / RATE)
        buffer[i] = buffer[boundary + i] * (1 - fraction) + buffer[i] * fraction
    return buffer[:boundary], .31


def render_clip(group, id, recipe):
    samples, peak = (effect if group == "effects" else ambience)(id, recipe)
    scale = 32767 * peak / max(abs(value) for value in samples)
    pcm = array("h", (round(value * scale) for value in samples))
    if sys.byteorder == "big":
        pcm.byteswap()
    file = f"{group}/{id}.mp3"
    path = AUDIO / file
    path.parent.mkdir(parents=True, exist_ok=True)
    command(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE), "-ac", "1",
             "-i", "-", "-c:a", "libmp3lame", "-b:a", "48k", path], input=pcm.tobytes())
    return dict(id=id, file=file, license="CC0-1.0", licensePage="LICENSES.md",
                source="src/scripts/prepare-audio.py", **clip_info(path))


def encode_music(row, cache):
    source = cache / row["file"]
    source.parent.mkdir(parents=True, exist_ok=True)
    if not source.is_file():
        request = Request(row["source"], headers={"User-Agent": "RevolutionAndEmpire/1.0 (open-source game audio)"})
        incomplete = source.with_suffix(".download")
        with urlopen(request, timeout=90) as data, incomplete.open("wb") as output:
            shutil.copyfileobj(data, output)
        incomplete.replace(source)
    digest = sha(source)
    if row.get("sourceSha256", digest) != digest:
        raise ValueError(f"Source MP3 hash changed: {row['id']}")
    path = AUDIO / row["file"]
    path.parent.mkdir(parents=True, exist_ok=True)
    loudness = "loudnorm=I=-19:TP=-2:LRA=11"
    measure = command(["ffmpeg", "-nostdin", "-nostats", "-hide_banner", "-i", source, "-af", loudness + ":print_format=json",
                       "-f", "null", "-"], capture_output=True, text=True)
    metrics, _ = json.JSONDecoder().raw_decode(measure.stderr[measure.stderr.rindex("{"):])
    settings = ":".join(f"{key}={metrics[field]}" for key, field in {
        "measured_I": "input_i", "measured_TP": "input_tp", "measured_LRA": "input_lra",
        "measured_thresh": "input_thresh", "offset": "target_offset",
    }.items())
    command(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", source, "-map_metadata", "-1",
             "-af", f"{loudness}:{settings}:linear=true", "-ar", "44100",
             "-c:a", "libmp3lame", "-b:a", "80k", path])
    print(row["id"], flush=True)
    return dict(row, sourceSha256=digest, **clip_info(path))


def verify(manifest):
    seen = set()
    assert len(manifest["tracks"]) >= 12
    assert {scene for row in manifest["tracks"] for scene in row["scenes"]} == SCENES
    assert {row["id"] for row in manifest["effects"]} == set(EFFECTS)
    assert {row["id"] for row in manifest["ambience"]} == set(AMBIENCE)
    for group in ("tracks", "effects", "ambience"):
        directory = "music" if group == "tracks" else group
        for row in manifest[group]:
            assert row["license"] == "CC0-1.0" and row["file"] == f"{directory}/{row['id']}.mp3", row
            assert row["id"] not in seen, row
            seen.add(row["id"])
            if group == "tracks":
                assert len(row["scenes"]) == len(set(row["scenes"])), row
                assert len(row["sourceSha256"]) == 64 and date.fromisoformat(row["verifiedOn"]), row
                assert row["source"].startswith("https://upload.wikimedia.org/"), row
                assert row["original"].startswith("https://commons.wikimedia.org/wiki/File:"), row
                assert row["licensePage"] == "https://archive.org/details/MusopenKickstarterRecordings", row
            else:
                assert row["licensePage"] == "LICENSES.md" and (ROOT / row["source"]).is_file(), row
            assert all(row[key] == val for key, val in clip_info(AUDIO / row["file"]).items()), row
    available = {path.relative_to(AUDIO).as_posix() for path in AUDIO.rglob("*.mp3")}
    assert available == {row["file"] for group in ("tracks", "effects", "ambience") for row in manifest[group]}
    print(f"{len(seen)} MP3 files verified")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--verify", action="store_true")
    mode.add_argument("--render", action="store_true")
    mode.add_argument("--music", action="store_true")
    parser.add_argument("--catalog", type=Path, help="Reviewed initial music metadata, for first import only")
    parser.add_argument("--cache", type=Path, help="Directory for source MP3s (required for --music)")
    args = parser.parse_args()
    if args.music and args.cache is None:
        parser.error("--music requires --cache")
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else dict(version=1, tracks=[], effects=[], ambience=[])
    if args.verify:
        verify(manifest)
        return
    if args.render:
        manifest["effects"] = [render_clip("effects", id, recipe) for id, recipe in EFFECTS.items()]
        manifest["ambience"] = [render_clip("ambience", id, recipe) for id, recipe in AMBIENCE.items()]
    if args.music:
        tracks = json.loads(args.catalog.read_text()) if args.catalog else manifest["tracks"]
        if len(tracks) < 12:
            parser.error("a reviewed catalog with at least 12 recordings is required")
        with ThreadPoolExecutor(max_workers=4) as pool:
            manifest["tracks"] = list(pool.map(lambda row: encode_music(row, args.cache), tracks))
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
