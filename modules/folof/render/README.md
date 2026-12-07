# folof offline renders

Frame-exact videos of a folof look, driven by a real song: one headless Brave draws every frame at the exact size, and ffmpeg encodes it. Time is the frame number over the fps, never the clock, so a slow machine only makes the render slower, not choppier.

Run from this folder (`./modules/folof/render`). Output goes to `Staging/Visuals/<date>/<song - format - preset>/`, with a `PROVENANCE.md` beside each video. The videos stay out of Git.

## One command per format

Spotify Canvas: 608×1080, a seamless loop of whole bars, 3 to 8 s, no audio.

```bash
bun render.ts "<project>/Songs/<song>/<song>.wav" --format canvas --start 7.2727
```

Music video: 1920×1080 (add `--4k` for 3840×2160), the whole song with its audio. Sections from the set's Structure track morph the form.

```bash
bun render.ts "<project>/Songs/<song>/<song> (preview).wav" --als "<project>/Songs/<song>/<song>.als" --format video
```

Square social cut: 1080×1080, with audio.

```bash
bun render.ts "<song.wav>" --format square --preset sacred-platonic-film --start 60 --seconds 10
```

Vertical social cut: 1080×1350 (4:5), with audio.

```bash
bun render.ts "<song.wav>" --format vertical --preset sacred-sri-yantra --seconds 8
```

Portrait 3:4: 1080×1440, with audio (the chrome voxels' own shape).

```bash
bun render.ts "<song.wav>" --format portrait --preset voxel-chrome --seconds 12
```

Story 9:16: 1080×1920, with audio (a story or a short; Canvas stays 608×1080).

```bash
bun render.ts "<song.wav>" --format story --preset voxel-ecto-bloom --seconds 15
```

## Options

- `--preset <id>`: any folof preset. The default is `sacred-flower-bloom` for Canvas and `sacred-metatron-kicks` for the rest.
- `--midi song.mid`: notes drive the note, pitch and velocity signals frame-exactly. Without it the visuals follow the audio analysis only.
- `--als song.als`: sections come from the set's Structure track and its tempo. Without it, sections are found where the sound changes most, snapped to bars.
- `--start`, `--seconds`: the stretch of the song to render. Canvas picks its own length.
- `--bars N`: the length of the Canvas loop, in bars.
- `--fps 30`.
- `--strength 1`.
- `--out <dir>`.

## How it works

1. `analyse.py` turns the song into a JSON file. For every frame it writes 32 log bands and 256 wave samples, using the same band edges and scaling as the live page. It also writes tempo, notes and sections as folof events.
2. `server.ts` bundles `page.ts` with Bun and serves `render.html` itself, so a source edit elsewhere can't reload the page mid-render. It pipes each posted PNG into `nice -n 15 ffmpeg` (libx264, yuv420p, crf 18). It answers only once the frame is written.
3. `render.ts` starts one headless Brave, nice'd, with its own throwaway profile. It waits for the last frame, closes Brave, then:
   - **Canvas:** draws half a second past the loop and fades that tail over the start, so the last frame leads into the first. A loop check then prints the seam difference next to the median and largest frame-to-frame step. A seam no bigger than the largest step is seamless.
   - **Every other format:** muxes the song's audio (AAC 320k).
4. Writes the provenance with `Tools/provenance.py` (model: none, plain shader maths).

## Spotify Canvas spec

Source: Spotify's own [Canvas guidelines](https://support.spotify.com/artists/article/canvas-guidelines/), checked 6 Dec 2026.

- 9:16 vertical.
- 3 to 8 seconds, as MP4 (or JPG).
- 720 to 1080 px tall. 608×1080 is used here.
- No audio.

[Fixing upload errors](https://support.spotify.com/us/artists/article/fix-spotify-canvas-upload-error/) covers why an upload is refused. Third-party guides also give an 8 MB file-size limit; the render warns above that.

Upload through Spotify for Artists. That step is yours.
