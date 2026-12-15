# AnyFileToMatCapShader

Drop in (almost) any file, turn it into an image, turn the image into a **MatCap**, and shade a 3D model with it. Everything runs in the browser with WebGPU; nothing is uploaded anywhere.

A MatCap ("material capture") is a picture of a lit sphere. The shader looks up each pixel's colour in that picture using only the direction the surface faces, as seen from the camera: no lights, no textures, no UV coordinates.

## Using it

- **Pick a MatCap** from the thumbnails (clay, chrome, glossy red, jade, pearl, toon, and a normals debug one).
- **Make your own:** drop any file on the page (or click the drop zone). The file becomes an image, the image is wrapped around a sphere and lit, and that sphere is the MatCap. The panel shows the sphere itself (not the flat image): **drag it to turn it**, or use the tabs **Image** (turn, tilt, roll, repeats, blur, sharpen, pixelate), **Color** (brightness, contrast, saturation, hue), **Light** and **Material** (Phong). Every value has a slider and a number field, double-clicking a label resets it, presets give a quick start, **Export PNG** downloads the MatCap, and **Save to the MatCap menu** keeps it in the picker (under "Your MatCaps", with a × to remove it) so you can come back to it later. Saved MatCaps stay in this browser (IndexedDB).
  - An exported PNG is the finished sphere, not the original file: dropping it back in as a file wraps it around a new sphere, so it will not look the same. To keep a MatCap you are happy with, save it to the menu instead (it is used as it is, like the built-in ones).
  - Images (PNG, JPG, WebP, GIF, BMP, AVIF) are used directly.
  - Everything else (SVG, PDF, documents, video, …) is converted to an image first by [p2r3/convert](https://github.com/p2r3/convert), in your browser. If convert cannot do it after 5 failed routes (or 10 minutes) it stops with a message. Plain-text files (JSON, CSV, code, …) it cannot handle are drawn as a page of text instead.
- **Pick a model** from the list, or upload one. `.obj` opens directly; STL, PLY, GLB, … are converted to OBJ first. Smooth normals are always recomputed.
- **Fly around:** click the canvas, mouse to look, `W A S D` to move, `Space` / `Shift` up / down, `Esc` to release. "Reset camera" in the panel. (Flying needs a mouse and keyboard; the panel works on a phone.)

## Running it

```
npm install          # or: bun install
npm run dev          # http://localhost:3000, needs a browser with WebGPU (recent Chrome / Edge, also tried in Firefox)
npm test             # unit tests (written and run on Node 22), no browser or GPU needed
```

Images, the built-in MatCaps, and `.obj` models work right away. **Converting other files needs the converter, which is built once:**

```
npm run build:convert   # needs bun (https://bun.sh)
```

This builds `src/convert/` (convert's own build, a few minutes and a few hundred MB) and installs the result in `public/convert/` (ignored by git). If it stops with errors about missing exports or "was not patched", see Troubleshooting below. Without it the app tells you so when you drop a file it cannot read itself; nothing else is affected. Run it again after updating `src/convert/`.

### Putting it on a web server

```
npm run build        # or: bun run build   (NOT `bun build`, that is bun's own bundler and does not run Vite)
```

Upload the whole `dist/` folder (it includes the converter, a few hundred MB) to any folder of a static web server, it uses relative paths and works from a sub-folder such as `https://server/~username/project/`. Two things to know:

- **ffmpeg needs a cross-origin isolated page**, which a page only is when the server sends the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. `npm run dev` and `npm run preview` send them. A plain static host usually cannot, so the page loads `coi-serviceworker.js`, which adds the headers with a service worker. That needs **HTTPS** (or localhost) and service workers not being blocked (some private-browsing modes block them). **The first visit reloads once** when the worker takes over. If the server can send the two headers itself, the worker does nothing. Without isolation, conversions that use ffmpeg (audio, video, many images) fail with "can't run without multithreading", and the error message says that the page is not isolated.
- **Open the browser's console if something is off:** `[coi-serviceworker] could not register …` means the worker was blocked, and `[convert-adapter] … animation frames per second` / `… in N s` lines show what the converter did.

### Troubleshooting

- **`npm` is blocked in PowerShell** ("running scripts is disabled"): use `npm.cmd` or a `cmd` window, or run `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` first.
- **`bun` not found after installing it:** the installer puts it in `%USERPROFILE%\.bun\bin`; add that folder to your PATH and open a new terminal. (Do not install bun with `npm install -g bun`, npm blocks its install script.)
- **`build:convert` fails with `"SimpleTTS" is not exported` or "was not patched":** convert patches its downloaded sources with `git apply`, which needs git on the PATH. The script already stops git from looking at this project's repo (that made it skip the patches). If it still fails, delete `src/convert/built` and `src/convert/.cache`, then run `npm run build:convert -- --force`.

- **The built site looks different from `npm run dev` (e.g. the 3D view is not full screen):** the built site loads `src/style.css` after the inline `<style>` of `index.html`, so a rule in both with the same specificity is won by `style.css`. The app's rules there are therefore more specific (`body > main`, `body canvas`); `test/layout.test.mjs` fails if a new one ties.
- **Dropping a PDF / SVG / document does not work, but PNG / JPG do:** only images skip the converter. Check that `public/convert/index.html` and `public/convert/ready.json` exist (they are made by `npm run build:convert`), **restart `npm run dev`** (the dev server only looks at `public/` when it starts), then try again. The message in the status bar says what went wrong; for more, open the browser console (F12). To test the converter exactly as a real server would serve it: `npm run build`, then `npm run preview`.

## Building and deploying

```
npm run build:convert   # once, see above
npm run build           # -> dist/
```

`dist/` uses relative URLs (`base: './'`), so it can be uploaded to any folder of a web server, e.g. `https://server/~username/project/`.

For the converter's multi-threaded parts (ffmpeg, i.e. video files) the server should send these headers on **all** files; `npm run dev` and `npm run preview` already do:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Without them everything else still works.

## How it is built

See [architecture.md](architecture.md) (the design, and §12 for what was built and where it differs). In short:

| Folder | What |
|---|---|
| `src/imageSource/` | file → image (`toImage.js`), file → OBJ text (`toObj.js`), the only code that talks to convert (`convertAdapter.js`) |
| `src/matcap/` | image → MatCap texture (`generateMatCap.js`, `matcapGenerate.wgsl`, the parameters and presets in `params.js`), the round preview (`matcapPreview.js`), the saved ones (`savedMatCaps.js`), loading the built-in ones |
| `src/renderer/` | model + MatCap → canvas (`matcap.wgsl`) |
| `src/model/`, `src/camera/`, `src/input/` | OBJ loading, smooth normals, fly camera |
| `src/ui/`, `src/main.js` | the panel, and the wiring |
| `src/convert/` | p2r3/convert, a git subtree that is **never edited** |
| `public/lib/` | the course helpers (MV.js, genmipmap.js, OBJParser.js), classic scripts |
| `tools/generate_matcaps.py` | makes the built-in MatCap images |

## Licence and credits

This project is licensed under the **GNU General Public License, version 2** (see `LICENSE`), because it includes and loads [p2r3/convert](https://github.com/p2r3/convert) (GPL-2.0-or-later, © PortalRunner and contributors), which does all the file conversion. See [CREDITS.md](CREDITS.md) for the MatCaps and models.

## Known limitations

- **Some conversions are slow, and that comes from the converter library, not from this app.** Conversions that run in convert's own handlers take as long as they take there. The worst case we measured is audio (mp3, m4a, wav, …): convert turns it into a spectrogram with its `meyda` handler, which spends almost all of its time in the `wavefile` library's per-sample JavaScript, about 20 seconds per minute of sound. FFmpeg decoding the same file takes about a second. Large PDFs, slide decks and videos can also take a while. The status line shows the elapsed time and says so when a conversion is slow. Fixing it properly means changing convert itself (a fork), see "Slow conversions" in `architecture.md`.
