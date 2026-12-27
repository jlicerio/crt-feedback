# CRT Feedback

Browser-based WebGL analog video feedback and CRT raster instrument with per-color gradient ramps, slit-scan trails, multi-clip video mixing, and a rotating live webcam reel.

Live page: https://jlicerio.github.io/crt-feedback/

## Features

- **Feedback & CRT chain:** WebGL feedback loop (zoom, rotate, drift, slope displacement, fBm noise warp, micro-scatter, `max` / `cross` blend) feeding bundled NTSCRT shaders (`vendor/ntscrt/ntscrt-core.js`) and a crisp post-CRT scanline pass (`horiz` / `vert` / `grid` with traveling noise wave).
- **Per-color gradient ramp editor:** Editable 2 to 8 stop ramps in `luma` or `rgb split` mode across 7 multi-hue palettes (`prism`, `solar-coral`, `acid-magenta`, `violet-bloom`, `cobalt-ice`, `crt-confetti`, `emerald-prism`).
- **Slit-scan pass:** `off`, `h-scan`, `v-scan`, and `slice` modes before ramp mapping.
- **3-slot media bank:** Drop or load local videos/images with `mix`, `replace`, or `luma key` blending, crossfade transitions, preset pairing, and IndexedDB persistence across reloads.
- **Live webcam + `cam 60s×3` reel:** Slot 4 (`CAM`) runs `getUserMedia` (audio off, optional mirror, never stored in IndexedDB) and cycles through 3 presets for 60 real wall-clock seconds each.
- **Fullscreen:** Adaptive viewport aspect ratio with auto-hiding controls on idle (`F` to toggle, `Esc` to exit).
- **Export:** Save PNG frame or record a 6 s WebM clip directly in the browser.

## Webcam presets (`cam 60s×3`)

| Preset | Duration | Palette / mode | Camera mix | Feedback & slit-scan | Scanlines |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `cam 1 · prism tape` | 60 s | `prism` (`luma`) | `replace` (0.92) | `cross`, decay 0.93, slit `off` | horizontal (128, wave 0.26) |
| `cam 2 · acid slit` | 60 s | `acid-magenta` (`rgb`) | `key` (0.95) | `max`, decay 0.95, `h-scan` (0.72) | grid (84, wave 0.38) |
| `cam 3 · violet echo` | 60 s | `violet-bloom` (`luma`) | `mix` (0.88) | `max`, decay 0.975, zoom 1.012, `slice` (0.52) | vertical (96, wave 0.32) |

## Keyboard shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / pause |
| `R` | Reset feedback buffer |
| `X` | Shuffle look |
| `F` | Toggle fullscreen |
| `Esc` | Exit fullscreen |

## Local preview

Run any static HTTP server from this folder (required for ES modules, IndexedDB, and webcam permissions):

```sh
python3 -m http.server 8781 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8781/`.

## Files

- `index.html` — standalone WebGL app and UI
- `fvs/crt-feedback.json` — palette ramps, control ranges, scene presets, and webcam sequence config (v8)
- `vendor/ntscrt/ntscrt-core.js` — bundled NTSCRT shader and parameter module
- `.nojekyll` — serves files directly on GitHub Pages
