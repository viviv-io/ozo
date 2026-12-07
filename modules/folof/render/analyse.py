#!/usr/bin/env python3.11
"""folof render analysis: one song in, one JSON out, so the offline renderer can drive the shaders frame by frame.

    python3.11 analyse.py <song.wav|.mp3|...> <out.json> [--fps 30] [--midi song.mid] [--als song.als] [--bpm 124]
                          [--start 0] [--seconds N]

Per frame (at the render fps): 32 log bands 0..1 over -90..-20 dB (the same band edges as signals.ts logBands:
30 Hz to 16 kHz, log spaced) and 256 waveform samples. Events in the shape of folof's FolofEvent:
  - tempo (from --bpm, the song folder's measurements.json, or an onset estimate),
  - notes from a MIDI file (--midi), frame-exact,
  - sections from a Live set's Structure track (--als), or found by novelty on band energy when there is none.
Plain numpy; ffmpeg decodes anything that isn't a WAV. Prints each step as it happens.
"""
import argparse, gzip, json, os, struct, subprocess, sys, xml.etree.ElementTree as ET
import numpy as np

SR = 48000


def step(msg):
    print(f"▸ {msg}", flush=True)


def decode(path, start, seconds):
    step(f"decoding {os.path.basename(path)} with ffmpeg (mono, {SR} Hz)")
    cmd = ["ffmpeg", "-v", "error", "-ss", str(start), "-i", path]
    if seconds:
        cmd += ["-t", str(seconds)]
    cmd += ["-f", "f32le", "-ac", "1", "-ar", str(SR), "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def bands_for(mag_db, n_fft, count=32, fmin=30.0, fmax=16000.0):
    hz_per = SR / 2 / (n_fft // 2)
    out = np.zeros(count, dtype=np.float32)
    for b in range(count):
        f0 = fmin * (fmax / fmin) ** (b / count)
        f1 = fmin * (fmax / fmin) ** ((b + 1) / count)
        i0 = max(0, int(np.floor(f0 / hz_per)))
        i1 = min(len(mag_db) - 1, max(i0, int(np.ceil(f1 / hz_per))))
        out[b] = np.clip((mag_db[i0:i1 + 1].mean() + 90) / 70, 0, 1)
    return out


def analyse(x, fps):
    n_fft = 2048
    hop = SR / fps
    frames = int(np.floor(len(x) / hop))
    win = np.blackman(n_fft).astype(np.float32)
    pad = np.concatenate([np.zeros(n_fft, np.float32), x, np.zeros(n_fft, np.float32)])
    out = []
    smooth = None
    for i in range(frames):
        c = int(i * hop) + n_fft  # frame centre in the padded signal
        seg = pad[c - n_fft // 2: c + n_fft // 2] * win
        spec = np.abs(np.fft.rfft(seg))[: n_fft // 2] / n_fft  # Web Audio scales by 1/N
        db = 20 * np.log10(np.maximum(spec, 1e-9))
        # like an AnalyserNode with smoothingTimeConstant 0.6 (on magnitudes), so renders match the live page
        smooth = db if smooth is None else 0.6 * smooth + 0.4 * db
        b = bands_for(smooth, n_fft)
        wave = pad[c - 128: c + 128]
        out.append({"bands": [round(float(v), 4) for v in b], "wave": [round(float(v), 4) for v in wave]})
    return out


def estimate_bpm(frames, fps):
    env = np.array([sum(f["bands"][:8]) for f in frames])
    flux = np.maximum(np.diff(env, prepend=env[0]), 0)
    flux -= flux.mean()
    best, best_bpm = -1e9, None
    for bpm in range(80, 175):
        lag = 60 / bpm * fps
        lo, hi = int(np.floor(lag)), int(np.ceil(lag))
        if hi >= len(flux) - 1:
            continue
        score = np.dot(flux[:-hi], flux[hi:]) + np.dot(flux[:-lo], flux[lo:])
        if score > best:
            best, best_bpm = score, bpm
    return best_bpm


def song_bpm(path):
    meas = os.path.join(os.path.dirname(path), "measurements.json")
    try:
        for m in json.load(open(meas)):
            if os.path.basename(m.get("file", "")) == os.path.basename(path) or m.get("name") == os.path.splitext(os.path.basename(path))[0]:
                return m.get("bpm")
    except Exception:
        return None
    return None


def read_midi(path):
    """A small Standard MIDI File reader: note on/off with times in seconds (tempo map honoured)."""
    data = open(path, "rb").read()
    if data[:4] != b"MThd":
        raise ValueError("not a MIDI file")
    _, _, ntrk, div = struct.unpack(">IHHH", data[4:14])
    pos, raw = 14, []
    for t in range(ntrk):
        assert data[pos:pos + 4] == b"MTrk"
        ln = struct.unpack(">I", data[pos + 4:pos + 8])[0]
        trk, pos = data[pos + 8: pos + 8 + ln], pos + 8 + ln
        i, tick, status = 0, 0, 0
        while i < len(trk):
            v = 0
            while True:
                b = trk[i]; i += 1; v = (v << 7) | (b & 0x7F)
                if b < 0x80:
                    break
            tick += v
            b = trk[i]
            if b >= 0x80:
                status = b; i += 1
            if status == 0xFF:
                kind = trk[i]; i += 1
                ln = 0
                while True:
                    c = trk[i]; i += 1; ln = (ln << 7) | (c & 0x7F)
                    if c < 0x80:
                        break
                if kind == 0x51:
                    raw.append((tick, "tempo", int.from_bytes(trk[i:i + 3], "big"), 0, t))
                i += ln
            elif status in (0xF0, 0xF7):
                ln = 0
                while True:
                    c = trk[i]; i += 1; ln = (ln << 7) | (c & 0x7F)
                    if c < 0x80:
                        break
                i += ln
            else:
                hi = status & 0xF0
                n = 1 if hi in (0xC0, 0xD0) else 2
                d = trk[i:i + n]; i += n
                if hi == 0x90 and d[1] > 0:
                    raw.append((tick, "on", d[0], d[1], t))
                elif hi == 0x80 or (hi == 0x90 and d[1] == 0):
                    raw.append((tick, "off", d[0], 0, t))
    raw.sort(key=lambda e: (e[0], 0 if e[1] == "tempo" else 1))
    us_per_q, last_tick, secs, out = 500000, 0, 0.0, []
    for tick, kind, a, b, trk in raw:
        secs += (tick - last_tick) * us_per_q / 1e6 / div
        last_tick = tick
        if kind == "tempo":
            us_per_q = a
        else:
            out.append({"type": "note", "at": round(secs, 5), "engine": f"track{trk}", "pitch": a, "velocity": round(b / 127, 3), "on": kind == "on"})
    return out


def als_sections(path):
    root = ET.fromstring(gzip.open(path).read())
    node = root.find(".//MainTrack//Tempo/Manual")  # Live 12 says MainTrack, older sets MasterTrack
    if node is None:
        node = root.find(".//MasterTrack//Tempo/Manual")
    tempo = float(node.get("Value"))
    for trk in root.iter("MidiTrack"):
        if trk.find("Name/EffectiveName").get("Value") != "Structure":
            continue
        secs = []
        for clip in trk.findall(".//ArrangerAutomation/Events/MidiClip"):  # arrangement clips only, not session slots
            start = float(clip.get("Time") or clip.find("CurrentStart").get("Value"))
            secs.append((start * 60 / tempo, clip.find("Name").get("Value")))
        secs.sort()
        return tempo, [{"type": "section", "at": round(t, 4), "index": i, "name": n} for i, (t, n) in enumerate(secs)]
    return tempo, []


def novelty_sections(frames, fps, bpm, min_bars=8):
    """Section changes where the band picture changes most, at least min_bars apart, snapped to bars."""
    X = np.array([f["bands"] for f in frames])
    if len(X) < fps * 8:
        return [{"type": "section", "at": 0.0, "index": 0, "name": "Start"}]
    bar = 4 * 60 / bpm
    k = int(fps * bar * 2)
    nov = np.zeros(len(X))
    for i in range(k, len(X) - k):
        nov[i] = np.linalg.norm(X[i - k:i].mean(0) - X[i:i + k].mean(0))
    picks, gap = [0.0], int(fps * bar * min_bars)
    order = np.argsort(-nov)
    for i in order:
        if nov[i] <= 0:
            break
        t = round(i / fps / bar) * bar
        if all(abs(t - p) >= gap / fps for p in picks):
            picks.append(t)
        if len(picks) >= 12:
            break
    picks.sort()
    return [{"type": "section", "at": round(t, 4), "index": i, "name": f"Section {i + 1}"} for i, t in enumerate(picks)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("song"); ap.add_argument("out")
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--midi"); ap.add_argument("--als"); ap.add_argument("--bpm", type=float)
    ap.add_argument("--start", type=float, default=0.0); ap.add_argument("--seconds", type=float)
    a = ap.parse_args()
    x = decode(a.song, a.start, a.seconds)
    step(f"{len(x) / SR:.2f} s of audio; analysing {a.fps} frames a second")
    frames = analyse(x, a.fps)
    step(f"{len(frames)} frames analysed")
    events, sections, bpm, how = [], [], a.bpm, "given"
    if a.als:
        tempo, sections = als_sections(a.als)
        bpm, how = (bpm, how) if bpm else (tempo, "the Live set")
        before = [s for s in sections if s["at"] < a.start - 1e-6][-1:]  # the section already playing at --start
        sections = [dict(s, at=0.0) for s in before] + [dict(s, at=round(s["at"] - a.start, 4)) for s in sections if s["at"] >= a.start - 1e-6]
        step(f"{len(sections)} sections from the Structure track in {os.path.basename(a.als)}")
    if not bpm:
        bpm, how = song_bpm(a.song), "measurements.json"
    if not bpm:
        bpm, how = estimate_bpm(frames, a.fps), "estimated from onsets"
    step(f"tempo {bpm} BPM ({how})")
    events.append({"type": "tempo", "at": 0.0, "bpm": bpm, "anchor": 0.0})
    if a.midi:
        notes = [dict(n, at=round(n["at"] - a.start, 5)) for n in read_midi(a.midi) if n["at"] >= a.start]
        events += notes
        step(f"{sum(1 for n in notes if n['on'])} notes from {os.path.basename(a.midi)} (they drive the note signals frame-exactly)")
    else:
        step("no MIDI: the visuals follow the audio analysis")
    if not sections:
        sections = novelty_sections(frames, a.fps, bpm)
        step(f"{len(sections)} sections found by novelty on the band energy")
    events += sections
    json.dump({"fps": a.fps, "bpm": bpm, "seconds": len(x) / SR, "song": os.path.abspath(a.song), "start": a.start,
               "frames": frames, "events": events, "sections": sections, "midi": bool(a.midi)}, open(a.out, "w"))
    step(f"wrote {a.out}")


if __name__ == "__main__":
    main()
