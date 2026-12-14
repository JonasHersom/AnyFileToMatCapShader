# AnyFileToMatCapShader – Architecture

**What it is:** one web page, mostly a 3D view. The object is shaded with a MatCap. The user picks a default MatCap, or uploads *any file*. The file is converted to an image (p2r3/convert), the image is wrapped around a sphere, and the "picture of that sphere" becomes the MatCap.

**Course:** 02561 Computer Graphics. Group of 2. Same stack as the worksheets (HTML, CSS, JS, WebGPU/WGSL, the course helpers). Kept deliberately small.

---

## 1. Scope

**In v1**

- 3D view, full viewport, first-person camera (WASD + mouse, as in worksheet 11).
- Built-in models (`public/models/*.obj`) and a built-in sphere. Upload a model: `.obj` directly, other formats through convert → OBJ.
- Built-in MatCaps (`public/matcaps/*.png`, open-source licensed) shown as clickable thumbnails.
- Upload any file convert can turn into an image → MatCap. Controls: turn / tilt / roll, repeats, blur, sharpen, pixelate, colour adjust, light direction, Phong (worksheet 4/5), presets, PNG export.
- Status line, error messages, preview of the converted image.

**Cut (on purpose)**

- Compute shaders, "lighting analysis", Sobel light detection, the `hybrid` mode. See §5.2 for the simpler replacement.
- three.js / glTF. OBJ only.
- Raw-bytes fallback for files convert cannot handle: they just give an error message (except plain text, see §12).
- Export button, MSAA, auto-rotate, background options, shadows/real lights.

**Stretch (only if time is left):** flat and mirror-ball mapping modes, cover vs. stretch aspect, MatCap PNG export.

---

## 2. Stack and build

| Thing | Choice | Why |
|---|---|---|
| Language | JavaScript ES modules (+ JSDoc where useful) | Same as the worksheets |
| Graphics | WebGPU + WGSL | Same as the worksheets |
| Build | **Vite + Bun**, run locally. `bun run build` → static `dist/` folder | convert needs Vite/Bun/TypeScript. The DTU server only gets `dist/`, nothing is installed there |
| Hosting | Static files on the DTU student server | `base: './'` in `vite.config.js` so the site works under `~username/…` |
| Shaders | `import code from './x.wgsl?raw'` | No `fetch` and no path problems after deployment |
| Course helpers | `MV.js`, `genmipmap.js`, `OBJParser.js` as **classic `<script>` tags**, `webgpu-utils.js` as an ES module (`src/gpu.js`) | They are written that way (they use globals). Copying them unchanged keeps worksheet code (camera, shaders) portable |
| HTTP headers | Available on the host | Only needed if convert's ffmpeg wants cross-origin isolation (check in the spike) |

`index.html` lives in the **project root** (Vite convention):

```html
<script src="./lib/MV.js"></script>
<script src="./lib/genmipmap.js"></script>
<script src="./lib/OBJParser.js"></script>
<script type="module" src="/src/main.js"></script>
```

The three classic scripts live untouched in `public/lib/`. Vite will warn that it leaves them as they are; that is what we want. Classic scripts run before the module, so the globals (`vec3`, `mat4`, `generateMipmap`, `readOBJFile`, …) exist when our modules start.

---

## 3. Data flow

```
 public/matcaps/*.png ──────────── createImageTexture ───────────────┐
                                                                     ▼
 user file ─► imageSource ─► ImageBitmap ─► matcap generator ─► GPUTexture (MatCap) ─► renderer ─► canvas
   (image: fast path;                       (1 render pass                                 ▲   ▲
    else convert → PNG)                      + mipmaps)                                    │   │
                                                                                           │   │
 public/models/*.obj ─────────┐                                                            │   │
 user model ─► (convert → OBJ)┴─► loadModel (smooth normals) ─► ModelData ─────────────────┘   │
                                                                                               │
 mouse + WASD ─► camera (from worksheet 11) ─► view matrix ────────────────────────────────────┘
```

Rules that keep the modules independent:

- The generator takes an **`ImageBitmap`**, not convert's `FileData`. Convert is just one way of *getting* an image.
- The generator returns a **`GPUTexture`**. It knows nothing about the renderer's bind groups.
- Only **one file** (`convertAdapter.js`) imports from `src/convert/`.
- `main.js` owns all app state. No module reaches into another module's state.

---

## 4. Repo layout

```
index.html
vite.config.js
package.json
public/
  lib/            MV.js  genmipmap.js  OBJParser.js      (untouched course files)
  models/         *.obj
  matcaps/        *.png  *.jpg                           
src/
  main.js                     state, wiring, render loop
  style.css                   own layout (see §6)
  gpu.js                      trimmed webgpu-utils.js
  models.js  matcaps.js       the lists of built-in models / MatCaps (name + url)
  convert/                    git subtree of p2r3/convert – NEVER edited by us
  imageSource/
    convertAdapter.js         the only importer of ./convert  → convertFile(file, 'png' | 'obj')
    toImage.js                fileToImage(file)  → ImageBitmap
    toObj.js                  fileToObjText(file) → string
  matcap/
    generateMatCap.js         createMatCapGenerator(device)
    matcapGenerate.wgsl
  renderer/
    Renderer.js               createRenderer(...)
    loadModel.js              OBJ → buffers with smooth normals, built-in sphere
    Camera.js                 port of worksheet 11 part 3
    matcap.wgsl
  ui/
    panel.js                  sidebar: model select, MatCap thumbnails, sliders, upload buttons, status
```

There is no `shader/` module, no `types.js` files and no class hierarchy. Each folder is a few functions, and the contracts are in §5.

---

## 5. Modules

### 5.1 imageSource (file → image / OBJ)

```js
/** Any file → ImageBitmap (max 2048 px on the long side). */
export async function fileToImage(file) {}

/** .obj → text directly; other 3D files → convert → OBJ text. */
export async function fileToObjText(file) {}

/** The ONLY place that touches ./convert. Returns convert's FileData (name + bytes). */
export async function convertFile(file, targetExt /* 'png' | 'obj' */) {}
```

`fileToImage`:

1. If the browser can decode it (png, jpg, webp, gif, bmp, avif): `createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })`. **No converter needed.** These options match what `createImageTexture` in the helpers does.
2. Otherwise: `const { convertFile } = await import('./convertAdapter.js')`. This is a **lazy import**, so the converter and its WASM are only loaded when needed.
3. Make a `Blob` from the PNG bytes, `createImageBitmap`, downscale to ≤ 2048 px if bigger (`resizeWidth/resizeHeight`).
4. Also keep the PNG `Blob` URL for the preview `<img>` in the panel.

Limits: reject files above a size limit (pick one, e.g. 100 MB) before converting.

### 5.2 matcap (ImageBitmap → MatCap texture)

A MatCap is literally a picture of a lit sphere seen from the front. So the generator is **one render pass** into a 512×512 texture (the "textured globe" of worksheet 6 and the Phong shading of worksheet 4/5, on an analytic sphere instead of a mesh), followed by `generateMipmap`.

```js
export function createMatCapGenerator(device, size = 512) {
  // owns ONE output texture (rgba8unorm, full mip chain, RENDER_ATTACHMENT | TEXTURE_BINDING)
  return {
    texture,                     // stable object: the renderer binds it once
    setSource(bitmap) {},        // uploads the image (with mips) and remembers it
    render(params) {},           // redraws `texture` in place + generateMipmap(device, texture)
    toPngBlob() {},              // the MatCap as a PNG
  };
}
// params: see DEFAULT_PARAMS in params.js (turn, repeats, blur, colour, light, material), all numbers
```

Because `texture` never changes, changing a value is just `render(params)`. The renderer's bind group is not touched. One 512² draw is cheap, and `main.js` renders at most once per frame.

**Layers (what the controls change), in the order the shader applies them:**

1. **Turn.** The view-space normal `n` is moved into the picture's own frame with a 3×3 rotation (yaw, pitch, roll; `params.js` builds the inverse and the shader multiplies by its three rows). The light is *not* turned, only the picture.
2. **Wrap.** Longitude / latitude of the turned normal give `u`, `v` over the **whole** sphere (360° × 180°). `tilesX` / `tilesY` repeat the picture around it, scaled around the centre so the middle of a repeat faces the viewer. The default is `tilesX = 2`: the whole picture on the front half and a copy on the back, which looks like the old "whole image on the front" and still shows the picture when turned. `tilesX = 1` is one wrap around the sphere. The sampler repeats in `u` (the seam at the back is filtered like anywhere else) and clamps in `v`; with `tilesY > 1` the shader uses `fract(v)`.
3. **Pixelate.** `uv` is snapped to square pixels of the source (`aspect = height / width`).
4. **Smooth.** `textureSampleLevel` on the source's mip chain. The level is chosen automatically from how many texels one MatCap pixel covers (measured from the `uv` of the two neighbouring pixels, seam-safe), so large images do not sparkle and the poles come out smooth, plus the user's blur (`blur * (mipCount - 1)`). From level 1 up a 3×3 tent filter hides the diamond pattern of a plain bilinear read of a tiny mip.
5. **Sharpen.** Unsharp mask: `s + k * (s - tap(lod + 2))`.
6. **Colour.** Hue (rotation around the grey axis), saturation, contrast, brightness, on the picture before it is lit.
7. **Light.** Phong: `La`, `kd`, `ks`, `shininess`, `Le`. This is the important layer: a plain wrapped image has colour but no sense of form (e.g. a mostly white PDF page). The lighting gives the MatCap its shape.
8. **Edge.** Pixels outside the disc use the rim normal, so the texture is extended radially. Linear filtering at the silhouette then never blends in black.

`generator.toPngBlob()` reads the 512² texture back (`COPY_SRC`, 2048 bytes per row, which satisfies WebGPU's 256-byte alignment) for the PNG export.

The panel shows the **generated sphere**, not the source image: `matcapPreview.js` draws `generator.texture` as a round picture into a second canvas (own WebGPU context, same device). `main.js` only marks the MatCap dirty on every change; the frame loop renders it once and redraws the preview.

```wgsl
// matcapGenerate.wgsl (the real file is the reference, this is the shape)
struct Params {                         // 128 bytes -> createUniformBuffer(device, 32), packed by params.js
  light: vec4f,                         // xyz: direction towards the light, view space
  rot0: vec4f, rot1: vec4f, rot2: vec4f,// rows of the view -> picture rotation
  kd: f32, ks: f32, shininess: f32, La: f32,
  Le: f32, lod: f32, sharpen: f32, pixelCells: f32,
  brightness: f32, contrast: f32, saturation: f32, hue: f32,
  tilesX: f32, tilesY: f32, aspect: f32, pixelSize: f32,
}
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;      // linear, mipmapFilter linear, REPEAT in u, clamp-to-edge in v
// main_vs: full-screen triangle strip, xy = -1..1 (y up), like genmipmap.js
// main_fs: sphereNormal -> pictureUV -> footprint (lod) -> pixelate -> tap -> colour -> Phong
```

Known look: the top and bottom rows of the image pinch to a point at the poles of the picture sphere (top and bottom of the disc by default, anywhere once tilted). That is expected for a lat-long wrap.

Colour space: everything stays non-sRGB (`rgba8unorm` textures, helper canvas format, `colorSpaceConversion: 'none'`). That is consistent with the worksheets. Don't mix in `-srgb` formats or the image will come out brighter.

### 5.3 renderer (model + MatCap → canvas)

```js
export function createRenderer({ canvas, device, context, canvasFormat }) {
  return {
    setModel(modelData) {},      // see loadModel.js
    setMatCap(texture) {},       // rebuilds the bind group (cheap)
    resize() {},                 // canvas pixel size + new depth texture (ResizeObserver in main.js)
    render(viewMatrix) {},       // writes the uniforms, draws, submits
  };
}
```

- One pipeline: `createPipeline(device, { shader, buffers: [POS_NORMAL_LAYOUT], format: canvasFormat, cull: 'none', depth: true })`.
- One uniform buffer (`createUniformBuffer(device, 48)`): `mvp`, `modelView`, `normalMat = normalMatrix(modelView)` (MV.js, mat4 inverse-transpose), each uploaded with `flatten(...)`.
- Bind group: uniform, MatCap texture view, sampler (linear, mipmapFilter linear, clamp-to-edge).
- Depth: `createDepthTexture`; `beginFrame(device, context, { clear, depthTexture })`.
- Draw: `drawIndexed` if the model has an index buffer, else `draw(vertexCount)` (the built-in sphere is non-indexed).

```wgsl
// matcap.wgsl
struct Uniforms { mvp: mat4x4f, modelView: mat4x4f, normalMat: mat4x4f }
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var matcap: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) nView: vec3f,
  @location(1) pView: vec3f,
}

@vertex fn main_vs(@location(0) pos: vec4f, @location(1) nrm: vec4f) -> VSOut {
  var o: VSOut;
  o.pos   = u.mvp * pos;
  o.nView = (u.normalMat * vec4f(nrm.xyz, 0.0)).xyz;      // VIEW space, not world space
  o.pView = (u.modelView * pos).xyz;
  return o;
}

@fragment fn main_fs(in: VSOut) -> @location(0) vec4f {
  var n = normalize(in.nView);                            // re-normalise after interpolation
  if (dot(n, in.pView) > 0.0) { n = -n; }                 // normal faces away from the eye: wrong winding/normals in an uploaded model
  let uv = vec2f(n.x, -n.y) * 0.5 + 0.5;                  // WebGPU v = 0 is the TOP, so flip y
  return vec4f(textureSample(matcap, samp, uv).rgb, 1.0);
}
```

Why view space: the MatCap is glued to the camera. If the normal were in world space, the shading would not follow the camera correctly. No `viewDir`, no `uv` attribute and no reflection vector is needed. A MatCap is not an environment map.

### 5.4 loadModel (OBJ → buffers)

```js
export async function loadObjFromUrl(device, url) {}   // built-in models
export async function loadObjFromText(device, text) {} // uploaded / converted models
export function createSphereModel(device, level = 5) {} // generateSphereWithNormals(level), non-indexed

// ModelData = { vertexBuffer, vertexCount, indexBuffer?, indexCount?, indexFormat?, modelMatrix }
```

Why our own loader instead of `createOBJBuffers` from the helpers:

- **`OBJParser.js` does not smooth normals.** It stores one normal per vertex position. If the file has no `vn`, that is the face normal of the *last* face touching the vertex, so the model looks faceted, which looks bad with a MatCap. We recompute **area-weighted smooth vertex normals** from `vertices` + `indices` (sum the un-normalised face cross products per vertex, then normalise). We always recompute, so there is one code path.
- **`mtllib` breaks uploads.** `OBJParser` fetches the `.mtl` relative to the URL. For a `blob:` URL that fetch rejects and the whole load fails. Strip `mtllib` and `usemtl` lines from the text before parsing. We don't use materials anyway.
- **Size normalisation.** From the bounds (`boundsMin/Max`), `modelMatrix = scalem(s,s,s) · translate(−centre)` with `s = 2 / maxExtent`, so every model fits a [−1, 1]³ box in front of the camera.

Flow for uploads: `text → strip mtllib/usemtl → Blob URL → readOBJFile(url, 1.0, false) → smooth normals → interleave [x y z 1 | nx ny nz 0] → buffers → revoke URL`. The interleaved layout is exactly `POS_NORMAL_LAYOUT`, as `createOBJBuffers` already does.

### 5.5 Camera (worksheet 11)

Port the camera of your worksheet 11 part 3: view direction as two angles, pointer lock on click, WASD + space/shift. `directionFromAngles` and `clamp` already exist in the helpers.

```js
export function createCamera(canvas) {
  return { update(dt) {}, viewMatrix() {}, reset() {} };
}
```

- Start at `(0, 0, 3)` looking down −z.
- Keys only count **while the pointer is locked** (Esc releases it), so typing/dragging in the side panel never moves the camera.
- A "Reset camera" button in the panel.

### 5.6 UI (`panel.js`) and `main.js`

A collapsible panel (`<details>`) over the canvas. The controls are built by `panel.js` from `PARAM_SPECS` / `TABS` in `params.js` (the helpers' `createControls` is not exported, see §6).

```
Model     [ select: Sphere, Bunny, … ]   [Upload model…]
MatCap    [ thumbnail grid of defaults ] [Upload file…]
          "Your MatCaps": thumbnails of the saved ones, each with a × (only when there are any)
          status: "Converting… / Generating… / Ready / Error: …"
          small <img> of the converted image
Generated MatCap only:
          round preview of the generated sphere (drag = turn it) · preset chips
          tabs Image | Color | Light | Material, each row = label · number field · slider
          [Reset all] [Export PNG]
          [Save to the MatCap menu]
          [Reset camera]    hint: "click the canvas, then WASD + mouse, Esc to release"
```

`main.js` holds the state and the only async logic:

```js
const state = { model, matcap: { kind: 'default' | 'generated', ... }, params, jobId: 0 };

async function onMatCapFile(file) {
  const id = ++state.jobId;                 // a newer upload makes older results stale
  setStatus('Converting…');
  try {
    const bitmap = await fileToImage(file);
    if (id !== state.jobId) return;         // user already dropped another file
    setStatus('Generating…');
    generator.setSource(bitmap);
    generator.render(state.params);
    renderer.setMatCap(generator.texture);
    setStatus('Ready');
  } catch (e) { if (id === state.jobId) setError(e.message); }
}
```

Same pattern for `onModelFile`. Dropping a file on the canvas counts as a MatCap upload. The model upload has its own button, so we never have to guess what a dropped file is. The render loop is `animate(canvas, (t, dt) => { camera.update(dt); renderer.render(camera.viewMatrix()); })`.

---

## 6. Reuse of the course helpers (verified against the real files)

| File | Use | Change |
|---|---|---|
| `MV.js` | Classic script. `vec*`, `mat4`, `mult`, `lookAt`, `translate`, `scalem`, `normalMatrix(m)` (mat4), `flatten(m)` (transposes for column-major upload) | none |
| `genmipmap.js` | Classic script. `generateMipmap(device, texture)` needs `mipLevelCount > 1` and usage `TEXTURE_BINDING \| RENDER_ATTACHMENT` | none |
| `OBJParser.js` | Classic script. `readOBJFile(url, scale, reverse)` → `{ vertices, normals, colors, indices }` (vec4 per vertex, `Uint32Array` indices, no UVs) | none (workarounds in `loadModel.js`) |
| `webgpu-utils.js` | Copy to `src/gpu.js` | **Keep:** math (`perspectiveWebGPU`, `clamp`, `directionFromAngles`, `rotationPart`), `initWebGPU`, `beginFrame`, buffers, `createUniformBuffer`, `vertexLayout` + `POS_NORMAL_LAYOUT`, `createPipeline`, `createDepthTexture`, `createImageTexture` (default MatCaps), `generateSphereWithNormals`, `createPhongControls`, `createControls`, `animate`. **Add:** `export` on `createControls` and `animate` (they are private today); `createTextureFromBitmap(device, bitmap, mipmaps)` (the texture half of `createImageTexture`); a resize helper. **Delete:** `WORKSHEETS`, `mountPart/Worksheet/Index`, header code, the 2D drawing section, ground/background quads, `shadowMatrix` |
| `style.css` | Take `:root` variables, `canvas`, `.controls`, `.error` | The rest (sticky header, tabs, `.part`) is for the worksheet site. Write a small own layout (full-viewport canvas + floating panel) |

Notes:

- `setupCanvas` fixes the canvas to a CSS pixel size, which we don't want for a full-viewport canvas. Use a `ResizeObserver` that sets `canvas.width/height = clientSize × devicePixelRatio` and recreates the depth texture.
- `initWebGPU` shares one device between all canvases. We only have one; fine.
- `createOBJBuffers` takes a **URL** and returns GPU buffers directly, so we can't inject smooth normals. That is why §5.4 has its own loader.

---

## 7. Integrating p2r3/convert

Facts that shape the design:

- Convert is an **app, not a library.** It has no `convert(file, 'png')` function. The unit is a *handler* (`init()`, `doConvert(inputFiles, inputFormat, outputFormat)`), and a graph search chains handlers. The logic that picks a path lives next to its UI code.
- It is **GPL-2.0.** Say so in our README. If our repo is public, our licence must be GPL-compatible.
- It is built with **Bun + Vite + TypeScript**, and expects WASM under `/convert/wasm/` (registered in its `vite.config.js`).
- Its own dependencies are **git submodules** (`src/handlers/…`). `git subtree` does not bring submodule contents with it.
- The first start builds a format list per handler (slow). It can be skipped by shipping a prebuilt cache file.

**Plan:** `convertAdapter.js` is a thin file that imports what it needs from `src/convert/` and exposes `convertFile(file, targetExt)`. We never edit the subtree. The **spike (§9, phase 0)** decides how the adapter gets its pieces:

- **A (preferred):** import the handlers, format detection and path finding from the subtree. Copy what convert's own tests do (`test/` has end-to-end conversion smoke tests that run without the UI).
- **B:** if A needs a one-line export in convert, patch the subtree minimally and note it in the README.
- **C (fallback):** run the whole convert app in a hidden `<iframe>` and talk to it with `postMessage`.

Two uses of the adapter: `png` for MatCap sources, `obj` for models. The docs list STL and OBJ among the 3D formats; the spike should check which inputs can really become OBJ.

Which files are accepted = whatever convert can turn into the target format. If it can't, show "Couldn't turn this file into an image" and let the user try another file. The preview `<img>` shows what convert actually produced.

---

## 8. Models

- `public/models/*.obj` only. Listed in `src/models.js` (name + relative URL, no leading `/`).
- The sphere is built in code (`generateSphereWithNormals(5)`). It's the best MatCap check: a sphere shows the MatCap itself.
- Credit the source and licence of every model/MatCap in `CREDITS.md`.
- Choose curved models (bunny, Suzanne, teapot, torus knot). A plane gives one flat colour with a MatCap; a cube shows three.
- Uploaded models: `.obj` directly; anything else through convert → OBJ. Size cap for uploads.

---

## 9. Plan (two people)

| Phase | Person A (rendering) | Person B (files) | Result |
|---|---|---|---|
| **0** | Vite + `index.html` + classic scripts + `gpu.js`; canvas clears, WebGPU works | **Convert spike** in a throwaway page: PDF/DOCX → PNG, STL → OBJ. Answer the questions below and pick A/B/C | Skeleton + decision about convert |
| **1** | `loadModel` (smooth normals), `matcap.wgsl`, `Renderer`, `Camera`; default MatCap PNGs + thumbnails; model select | `toImage.js` fast path (images only) | Shaded models, switchable MatCaps |
| **2** | Wire the UI panel | `generateMatCap` + `matcapGenerate.wgsl` + sliders | Upload a PNG → MatCap |
| **3** | Model upload (`toObj.js`, `.obj` direct) | `convertAdapter.js` → `toImage.js` slow path | Any supported file → MatCap; any supported model → OBJ |
| **4** | Status/errors, stale-job handling, mobile layout | Deploy test: build, upload `dist/` to a **sub-folder** of the DTU server, verify WASM paths, README (GPL note, credits) | Final site |

**Spike questions (write the answers into this file):**

1. Does `src/convert/src/handlers/` have all its files, or are there empty submodule folders? (`find src/convert/src/handlers -maxdepth 1 -type d -empty`)
2. How do convert's `test/` files run a conversion without the UI? Copy that into the adapter.
3. Where do WASM/asset URLs come from? If `/convert/wasm/` is hard-coded, it breaks under `~username/…`. It must work from a sub-path.
4. What exactly is `FileData` in `src/FormatHandler.ts` (field names)?
5. Can we load only a subset of handlers (image, document, font, 3D) to shrink `dist/`? What is the size of `dist/`?
6. Does a conversion freeze the page (then consider a worker) or does ffmpeg need `COOP/COEP` headers (the host can set them)?
7. Ship the prebuilt format-list cache to avoid the slow first start.
8. Which extensions work? Put the result in the panel as a hint.

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Convert integration is more work than expected | Phase 0 spike first; image fast path means the app works without convert; fallback C |
| WASM/asset paths break on the DTU sub-path | `base: './'`; test a sub-folder deployment before the deadline |
| `dist/` is large (many handlers) | Lazy `import()` of the adapter; trim handlers if needed |
| Conversion output is a useless image (e.g. white PDF page) | The lighting layer (§5.2) still gives form; preview shows the input |
| Source image has transparency | `mix(white, rgb, a)` in the generator shader |
| Huge source image or file | ≤ 2048 px downscale; file size cap |
| Uploaded OBJ has `mtllib`, no normals, or wrong winding | Strip `mtllib`; always recompute smooth normals; two-sided normal test in `matcap.wgsl` |
| User drops a second file while the first converts | `jobId` check in `main.js` |
| No WebGPU | `initWebGPU` throws "WebGPU is not supported…"; show it in the page |
| GPL-2.0 from convert | State it in README; choose a compatible licence; credit MatCaps and models |

---

## 11. Defaults assumed

Not decided explicitly yet; change them here if you disagree.

- MatCap generation is **render passes**, not compute shaders.
- Mapping = the image wraps the whole sphere, repeated twice around it by default (so the whole image is on the front, as before), **stretched** to the image's own aspect.
- Smooth normals are **always** recomputed for OBJ models.
- Two explicit upload buttons (MatCap source / model); drag-and-drop onto the canvas is a MatCap upload.
- No web worker unless the spike shows the page freezing.
- No export button, MSAA, auto-rotate, or background options.


---

## 12. As built

What was built, and where it differs from the plan above. Everything marked "read from source" comes from reading `src/convert/`, not from running it: nothing could be run on the machine this was written on (no WebGPU, no network, so convert was never built). **Test it in a browser.**

**Layout.** The real folders differ from §4: `src/gpu/` (`device.js`, `buffers.js`, `pipeline.js`) replaces `gpu.js` and the copied webgpu-utils; `src/renderer/renderer.js` is lowercase; `src/math/mv.js` wraps the MV.js globals; the course helpers live in `public/lib/`. `basic.wgsl` was replaced by `matcap.wgsl`.

**§7 decision: option C, without postMessage.** Option A is not possible: convert's handlers need its own build (bun, prebuilt tools in `built/`, WASM, workers) and are chosen by a path search that lives in `src/main.ts`; convert's own tests start the whole built app in a headless browser and call `window.tryConvertByTraversing`. So `convertAdapter.js` does the same: `scripts/build-convert.mjs` builds convert and copies it to `public/convert/`, and the adapter loads that into a hidden **same-origin** iframe and calls `tryConvertByTraversing(files, from, to)` directly. No `postMessage`, nothing is imported from `src/convert/`, and convert is not edited. The adapter finds the `from` formats by extension / MIME type in `window.handlerDefs`, asks for the target `image/png` or `model/obj`, copies the bytes into the iframe's realm (its handlers use `instanceof Uint8Array`), and runs one conversion at a time (convert keeps its search state in module variables). It knows the converter is ready when convert logs `Built initial format list.`.

**Spike answers (read from source):**

1. No empty submodule folders: `src/convert/src/handlers/` has all 89 files. (Convert's other tools come from `prebuilt/` and `bun run build:assemble`.)
2. Convert's tests run the built app in puppeteer and use `window.tryConvertByTraversing` / `window.handlerDefs`. That is what the adapter uses.
3. Convert's `vite.config.js` has `base: './'` and builds its URLs from `import.meta.env.BASE_URL`, so it works from a sub-folder; it is placed at `convert/` next to our `index.html`. **Not verified by a deployment test.**
4. `FileData` is `{ name: string, path?: string, bytes: Uint8Array }`. A path node is `{ handler, format }`; `ConvertPathNode` in `FormatHandler.ts`.
5. Not done: no handlers were removed. Convert is loaded lazily and only at the first file the browser cannot decode itself. Size of `dist/` unknown (never built).
6. Handlers run in workers (`offload`), so the page does not freeze. ffmpeg wants cross-origin isolation: the dev/preview server sends COOP/COEP, a production server should (README). Without it convert's `mini-coi.js` tries a service-worker workaround.
7. `scripts/build-convert.mjs` runs convert's `cache:build`, which writes `dist/cache.json` (its list of formats). If that step fails, the converter still works but starts slowly.
8. Not done: the accepted extensions are whatever convert's graph can reach, computed at runtime. The panel shows a general hint only. Convert's `threejs` handler reads STL, PLY, GLB, GLTF, FBX, DAE, 3MF and writes OBJ, so the model upload accepts those.

**Other deviations.**

- `matcapGenerate.wgsl` skips `atan2` when `x` and `z` are both ~0 (undefined at the poles of the picture sphere).
- The generator flattens the image on white *before* building the mip chain (a canvas draw), so transparent areas do not darken the blur; the shader's `mix(white, rgb, a)` stays as a second safety.
- The generated MatCap is a separate state: choosing a built-in thumbnail hides the controls and shows "Use my generated MatCap" to come back without converting again.
- A drop anywhere on the page is a MatCap upload (models have their own button).
- Converting a file stops when a newer file, a thumbnail, or another model is chosen (`AbortController` + job ids).
- Cut as planned: MatCap resolution option, MSAA, auto-rotate, background options. (The export button and the colour / blur controls were added later, see below.)
- **The iframe loads `convert/index.html`, not `convert/`.** The Vite dev server only serves files of `public/` by their full name; for the folder url it falls back to our own `index.html`, which would load this app inside itself. The adapter also recognises that case (a `#canvas` in the iframe) and fails with a message instead of waiting for the timeout.
- **`build:convert` and the outer git repo.** Convert patches its downloaded sources with `git apply --directory=built/<name>`, run in `src/convert/`. Inside our repo `git apply` silently skips those patches (exit code 0), and convert's vite build then fails with `"SimpleTTS" is not exported …` / `"Decrypter" is not exported …`. `scripts/build-convert.mjs` sets `GIT_CEILING_DIRECTORIES` so git does not see our repo, assembles with `--force` the first time (convert's hash only covers inputs, so unpatched output looks up to date), and checks that the patches went in. Found by running it on Windows, reproduced with plain git.
- Tests: `npm test` covers the parameter packing, format matching, the adapter, the iframe loader (with fakes) and the input pipeline. The shaders, the iframe against the real convert, and the UI were not run.

**Later changes.**

- **Controls.** The three-slider panel became the tabbed editor of §5.2 / §5.6 (`params.js` holds the parameters, the ranges, the presets and the rotation maths; a preset never moves the sphere). Four tabs instead of three: colour adjust has its own *Color* tab.
- **JSON (and other formats that share an extension).** `.json` matches about eight formats in convert's list. `candidateSourceFormats` used to keep the first handler's, which is pandoc's `csljson` (a bibliography format), so any ordinary JSON failed with `key "items" not found`. Inside one rank (extension + MIME, extension, MIME) the generic format, the one named like the extension, now comes first.
- **Convert's search never gives up.** `tryConvertByTraversing` loops `for (;;)` over the found paths and takes the next one after every failure. We cannot edit convert, so the adapter wraps the iframe's `console.error`, counts convert's `Conversion path failed` lines over all formats tried, and aborts the search (its own `AbortSignal`, linked to the caller's) after 5. A 10 minute timeout covers searches that loop without logging. The result is a `ConversionGaveUpError` with "Something went wrong … Try a different file". `conversionLimits` in `convertAdapter.js` holds both numbers.
- **Text fallback.** If conversion fails or gives up and the file is plain UTF-8 text (no NULs, hardly any control characters, up to 8 MB; only the first 256 KB is drawn; `.json` is indented), `textToImage.js` draws it onto a white 1024² page and that is used as the image. The status line says so.
- **Tests.** `npm test` now also covers the rotation maths and packing, presets, the failure cap, the candidate ranking and the text fallback. The shader was additionally run on a real WebGPU implementation (Dawn on a software Vulkan driver, outside the repo) with a test image to check orientation, repeats, poles, blur, sharpen, pixelate, colour and light, and the PNG read-back. The browser UI was checked in jsdom against the real `index.html`. Not run: the real converter, a real GPU, the preview canvas and the browser build in an actual browser.
- **Saved MatCaps.** "Save to the MatCap menu" stores the finished 512² PNG (`generator.toPngBlob()`) in IndexedDB (`savedMatCaps.js`: database `anyfile-to-matcap`, store `saved-matcaps`, records `{ id, name, created, blob }`) and adds it to the picker. A saved MatCap is used exactly like a built-in one (`loadMatCapTextureFromBlob`, no generator, no settings), so it does not bring back the source file or the sliders. The name comes from the file (`Report`, `Report 2`, …). The store works against a tiny backend interface and falls back to memory when IndexedDB is not available (the status line then says it only lasts until the page is closed). Removing asks for confirmation.
- **Export and re-import are not the same thing.** The exported PNG is the lit sphere; dropping it as a file goes through the generator again and wraps it around a new sphere. This is by design (a dropped image is always a *source*), and it is why saving to the menu exists. A "use this image as a MatCap as it is" option for dropped files was not added.
- **Slow conversions (animation frames).** Convert waits for animation frames constantly: `Promise.all([doConvert(...), rAF+rAF])` after every step of a path, two frames after every failed step, and inside handlers (`htmlToSvg`, `pptxRenderer`, `epub`, and pdf.js, which draws a page in chunks, one chunk per frame). In a page you look at that is 60 frames a second and invisible. Our converter iframe used to sit at `left:-10000px; visibility:hidden`, and browsers throttle (Firefox: about 1 frame a second) or stop frames in frames that are off screen or hidden, so a complex PDF page took minutes while convert on its own, in a visible tab, took seconds. Two changes in `convertAdapter.js`: the iframe is now in the viewport with `opacity:0` behind the page (`CONVERTER_FRAME_STYLE`, no `visibility:hidden`, no `display:none`, no off-screen position), and the iframe window's `requestAnimationFrame` / `cancelAnimationFrame` are replaced by 16 ms timers (`useTimerAnimationFrames`, installed when the window is found and again before every conversion), so nothing depends on the browser deciding the frame is visible. Nothing in convert needs a real frame; the page is never shown. This is an environment shim on the iframe's window, like the `console.error` wrapper; convert itself is not edited.
- **Diagnostics for slow conversions.** The browser console shows `[convert-adapter] the converter window gets N animation frames per second` once per converter start (it is measured before the replacement: ~60 is normal, about 1 or 0 means the browser was throttling the iframe), and `[convert-adapter] file.pdf -> .png in 12.3 s (2 failed routes, from mupdf/pdf)` after every conversion. If a conversion is still slow with 60 fps, the time is in convert's own steps or in failed routes (each one runs a real conversion before it fails), and those two lines say which.
- **Slow conversions: audio.** The animation-frame fix above only helps handlers that run in the iframe's page (PDF, HTML, slides, EPUB). It does nothing for handlers that run in workers. A 2 MB `.m4a` took 54.8 s with 0 failed routes (`FFmpeg m4a -> wav`, then `meyda wav -> png`). Measured by running convert's own code in Node on a synthetic 150 s stereo 44.1 kHz track (2.4 MB AAC):

  | step | time |
  |---|---|
  | convert's ffmpeg core, `-i file_0.m4a -f wav output` | 0.8 s |
  | `wavefile` `toBitDepth('32f')` | 19.5 s |
  | `wavefile` `toSampleRate(44100)` (it resamples even when the rate already matches) | 27.8 s |
  | `wavefile` `getSamples(false, Float32Array)` | 5.8 s |
  | Meyda `complexSpectrum` for all 6459 frames, plus the per-bin work | 0.9 s |

  So about 99% of the time is `wavefile` converting samples one by one in plain JavaScript, in `meyda`'s `doConvert`, and it grows linearly with the length of the track (about 20 s per minute of sound, in Node; Firefox may be slower). It cannot be fixed from this side without replacing a step of the conversion: the adapter only chooses where to start and end, and convert has no other route from audio to an image. A fix in convert would be small: skip `toSampleRate` when the rate already matches, and read the PCM samples straight from the `DataView` instead of through `toBitDepth` / `getSamples`. Options on our side, not built: decode audio ourselves (`AudioContext.decodeAudioData`, which also handles m4a / mp3 / ogg / flac) and draw our own spectrogram, about 1 to 2 seconds and a nicer-looking image than convert's phase-encoded one; or decode, keep only the first N seconds and hand convert a WAV (the time then depends on N). The status line (`statusLine` in `convertAdapter.js`) shows the elapsed time and, after 8 s, says that some conversions are slow with the converter library.
- **convert's own web UI.** On convert.to.it the same file offered the conversion but then found no path. This adapter calls the same search function (`tryConvertByTraversing`) without the UI's settings and found one (`m4a -> wav -> png`). We did not look into why the UI fails.
