# AnyFileToMatCapShader - Architecture

## Overview

AnyFileToMatCapShader is a browser-based 3D viewer and MatCap generator. It uses WebGPU to render a selected model with a material-capture texture. A MatCap can be selected from the built-in collection or generated from a user-provided file.

The application runs client-side. Images the browser can decode are used directly; other supported files are converted in the browser through the converter integration. A generated MatCap can be adjusted, previewed, exported as a PNG, or saved in the current browser for later use.

The application is implemented with JavaScript ES modules, WebGPU, WGSL, and Vite. It has no application framework or server-side runtime.

## Runtime experience

The page provides a full-viewport 3D canvas with an overlay control panel. The panel contains:

- A picker for built-in MatCaps and MatCaps saved by the user.
- A file drop zone for generating a MatCap from an image or another file type.
- A generated-MatCap editor with a live sphere preview, presets, and four parameter tabs: Image, Color, Light, and Material.
- PNG export and browser-local save/delete actions for generated MatCaps.
- A model selector, a 3D-file upload action, and a camera reset action.
- A status line and an FPS display.

The model viewer starts with a built-in model and MatCap. The default models are a procedural sphere and OBJ assets listed in `src/models.js`. Built-in MatCaps are listed in `src/matcaps.js`.

Camera movement is activated by clicking the canvas to acquire pointer lock. Mouse movement changes the viewing direction; `W`, `A`, `S`, and `D` move horizontally, `Space` moves up, `Shift` moves down, and `Esc` releases pointer lock. The controls panel remains independent of camera input.

## Runtime data flow

```text
Built-in MatCap image ──► matcapTexture.js ──► GPU texture ───────────┐
                                                                     │
User file ──► toImage.js ──► ImageBitmap ──► generateMatCap.js ───────┤
                 │                         │                         │
                 ├── browser image decode  └── generated MatCap      │
                 ├── convertAdapter.js                                ▼
                 └── textToImage.js fallback                       renderer.js ──► canvas
                                                                     ▲
Built-in OBJ URL ────────────────┐                                   │
Uploaded OBJ ──► toObj.js ───────┤                                   │
Other 3D file ─► converter ──────┴─► objLoader.js ─► MeshData ─► gpuMesh.js
                                                                     ▲
Mouse + keyboard ─► firstPersonInput.js ─► flyCamera.js ─────────────┘
```

`main.js` is the composition root. It creates the WebGPU device, renderer, camera, input handler, MatCap generator, preview, and UI. It owns application state and coordinates asynchronous work. Feature modules expose functions and callbacks rather than reaching into the state of other modules.

## Source tree

```text
index.html                         Page structure, overlay UI, app-specific styles, script order
vite.config.js                     Vite configuration and development/preview headers
package.json                       Scripts and Vite dependency
scripts/
  build-convert.mjs                Builds and installs the file-converter distribution
public/
  coi-serviceworker.js             Cross-origin-isolation fallback for static hosting
  lib/
    MV.js                           Matrix/vector helper globals
    genmipmap.js                    GPU mipmap helper globals
    OBJParser.js                    OBJ parser global
  models/                           Built-in OBJ files and related model assets
  matcaps/                          Built-in MatCap images
src/
  main.js                           Application setup, state, event wiring, render loop
  style.css                         Global theme tokens and base page styles
  models.js                         Built-in model definitions
  matcaps.js                        Built-in MatCap definitions
  camera/
    flyCamera.js                    First-person camera state and view matrix
  gpu/
    device.js                       WebGPU initialization, canvas sizing, frame/depth helpers
    buffers.js                      Vertex, index, and uniform buffer helpers
    pipeline.js                     Vertex layouts and render-pipeline creation
  imageSource/
    formats.js                      Converter source-format selection and ranking
    convertAdapter.js                Boundary to the separately built converter
    toImage.js                       File-to-ImageBitmap pipeline
    toObj.js                         3D-file-to-OBJ-text pipeline
    textToImage.js                   Plain-text fallback image generation
  input/
    firstPersonInput.js              Pointer-lock, mouse, and keyboard input
  matcap/
    generateMatCap.js                GPU MatCap generation and PNG readback
    matcapGenerate.wgsl              MatCap-generation shader
    matcapPreview.js                 Generated MatCap sphere preview
    matcapPreview.wgsl               Preview-sphere shader
    matcapTexture.js                 Image decoding and MatCap texture upload
    params.js                        Defaults, controls, presets, and GPU parameter packing
    savedMatCaps.js                  IndexedDB-backed saved MatCap store
  math/
    mv.js                            Typed access to MV.js globals
    transforms.js                    Projection, direction, and model-fit helpers
  model/
    geometry.js                      CPU mesh bounds and smooth-normal calculations
    gpuMesh.js                       CPU mesh upload to GPU buffers
    objLoader.js                     OBJ parsing and MeshData creation
    primitives.js                    Procedural sphere geometry
  renderer/
    renderer.js                      Main model render pipeline and draw calls
    matcap.wgsl                      Model vertex and MatCap fragment shader
  ui/
    panel.js                         DOM controls and callback-based UI API
test/                                Node test suite
 tools/
  generate_matcaps.py                Generates the built-in MatCap image assets
```

The converter's own source is maintained separately under `src/convert/` in a full checkout; it is intentionally omitted from this project snapshot. `scripts/build-convert.mjs` builds that source into `public/convert/`, which is the runtime directory loaded by the application. The generated converter output is not part of the hand-written application modules.

## Application orchestration

### `main.js`

`main.js` wires the application together and owns state shared across features:

- The currently displayed model and uploaded model data.
- The current built-in, saved, or generated MatCap selection.
- Cached GPU textures for MatCaps already loaded.
- The generated MatCap source, parameter values, preview URL, and pending render state.
- Request identifiers and `AbortController` instances used to ignore or cancel superseded file operations.

Model and MatCap changes use request identifiers so a slower, earlier operation cannot replace a newer user selection. File conversion can be aborted when a newer file or selection supersedes it. The generated MatCap is marked dirty by parameter changes and redrawn once in the animation frame, rather than once for every input event.

The animation loop updates the camera, resizes the canvas when its display size changes, flushes any pending generated-MatCap render, draws the model, and updates the FPS display.

### `ui/panel.js` and `index.html`

`index.html` defines the canvas and the elements that make up the overlay. It also contains the app-specific layout and component styles. `src/style.css` supplies only global theme variables and base document styling.

`panel.js` looks up those elements and exposes a small API for populating model and MatCap pickers, creating parameter controls and presets, updating status, and reporting user actions through callbacks. It does not own application state or perform WebGPU work, file conversion, or parameter calculations.

## Model loading and rendering

### Model input

`src/models.js` describes the built-in model options. The sphere is generated by `model/primitives.js`; the other built-in models are loaded from `public/models/` as OBJ text.

For user uploads, `imageSource/toObj.js` reads `.obj` files directly. Other accepted 3D formats are passed to the converter and requested as OBJ. The resulting text is parsed by `model/objLoader.js` using the `OBJDoc` global supplied by `public/lib/OBJParser.js`.

The OBJ loader removes material-library and material-use declarations because the viewer does not render OBJ materials. It validates the parsed geometry, computes bounds from referenced vertices, and recomputes smooth, area-weighted vertex normals. Its output is CPU-side `MeshData`:

```js
{
  positions: Float32Array, // xyz per vertex
  normals: Float32Array,   // normalized xyz per vertex
  indices: Uint32Array,    // triangle indices
  bounds: { /* computed bounds and center/extent data */ }
}
```

`model/gpuMesh.js` interleaves position and normal data and uploads the vertex and index buffers. `math/transforms.js` provides a model transform that centers the mesh and scales its largest dimension to two world units.

### WebGPU renderer

`gpu/device.js` requests the WebGPU adapter and device, configures the canvas context, and provides canvas-resize, depth-texture, and render-pass helpers. `gpu/buffers.js` creates vertex, index, and uniform buffers. `gpu/pipeline.js` describes vertex-buffer layouts and creates render pipelines.

`renderer/renderer.js` owns the model render pipeline, its uniform buffer, sampler, and depth texture. The public renderer interface accepts a GPU mesh and MatCap texture and renders them using a view matrix from the camera. It does not load files, handle input, or generate MatCaps.

`renderer/matcap.wgsl` transforms mesh normals into view space and uses the resulting normal direction to look up a colour in the MatCap texture. The surface is shaded by the captured appearance stored in the MatCap; the model-rendering shader does not calculate scene lights or use model UV coordinates.

## MatCap generation

### File-to-image pipeline

`imageSource/toImage.js` produces an `ImageBitmap` and a preview URL:

1. It rejects empty files and files larger than 100 MB.
2. If the browser can decode the file as an image, it decodes it directly without loading the converter.
3. Otherwise, it lazily imports `convertAdapter.js` and requests PNG output from the converter.
4. If conversion fails and the input is readable plain text, `textToImage.js` renders the text onto a page and supplies that image instead.
5. The resulting bitmap is scaled down when its longest side exceeds 2048 pixels.

The caller owns the returned bitmap and preview URL and releases them when they are no longer needed. Conversion status is reported through the UI, and an `AbortSignal` is passed through the file pipeline.

### Converter boundary

`convertAdapter.js` isolates the application from the converter's implementation. It loads the built converter from `public/convert/` in a hidden, same-origin iframe and asks it to convert a file to either PNG or OBJ. The converter is loaded on demand, so browser-decodable images and direct OBJ uploads do not pay its startup cost.

`imageSource/formats.js` selects and ranks compatible source formats from the converter's advertised format list. The adapter serializes conversion jobs because the converter keeps shared search state, and it handles readiness, status reporting, cancellation, failure limits, and error reporting. It also replaces the hidden iframe's animation-frame callbacks with timer callbacks so background-frame throttling does not unnecessarily slow conversions. The converter itself is treated as an external subsystem; application modules consume its PNG or OBJ bytes through this adapter rather than importing converter internals.

### GPU generation

`matcap/generateMatCap.js` creates a fixed-size 512 × 512 `rgba8unorm` output texture and a render pipeline using `matcap/matcapGenerate.wgsl`. The source image is uploaded to a GPU texture with mipmaps. The generator keeps its output texture stable so the model renderer can continue using the same texture binding while the MatCap is regenerated.

The generation shader maps the source image over a sphere and applies the current settings in this order:

1. Rotate the picture using yaw, pitch, and roll.
2. Repeat it around the equator and between the poles.
3. Optionally quantize the image coordinates for pixelation.
4. Sample the source mip chain for filtering and blur.
5. Apply unsharp-mask sharpening.
6. Adjust brightness, contrast, saturation, and hue.
7. Apply the configured Phong lighting and material parameters.
8. Produce the circular MatCap image, with the rim handled at the edge of the disc.

The source image is flattened against white before its mip chain is generated, so transparent source pixels do not introduce dark fringes in blurred areas. The generated texture is mipmapped after each render so it can also be sampled cleanly by the model renderer.

`matcap/params.js` is the single source of truth for default values, parameter ranges, tab grouping, presets, rotation helpers, and the 32-float uniform layout shared with the generation shader.

### Preview, export, and saved MatCaps

`matcap/matcapPreview.js` draws the generated texture on a sphere in the panel using `matcap/matcapPreview.wgsl`. Dragging this preview changes the picture orientation parameters.

PNG export reads the generated GPU texture back to the CPU and encodes it through an `OffscreenCanvas`. Saved MatCaps store the finished PNG rather than the original source file or editable parameter set. `matcap/savedMatCaps.js` persists these records in IndexedDB and falls back to an in-memory store when IndexedDB is unavailable. Saved MatCaps are loaded into the picker at startup and remain local to the browser profile.

Selecting a built-in or saved MatCap does not discard the generated MatCap state. The user can return to the generated texture through the **Use my generated MatCap** action while its source remains available in the current session.

## Camera and mathematics

`input/firstPersonInput.js` handles pointer lock, mouse movement, and the configured keyboard bindings. It reports input intent without knowing about the camera. `camera/flyCamera.js` consumes that intent to update the camera position and viewing angles and to construct a view matrix.

`math/mv.js` is the only module that reads the globals provided by `MV.js`. Other modules import the vector and matrix functions they need from this wrapper. `math/transforms.js` contains the projection conversion required for WebGPU depth coordinates, direction helpers, and the model-fitting transform.

## Runtime helper scripts

The three files in `public/lib/` are loaded as classic scripts near the end of `index.html`, before `src/main.js` runs as an ES module:

- `MV.js` provides the vector and matrix functions wrapped by `math/mv.js`.
- `genmipmap.js` provides `generateMipmap` and `numMipLevels`, used by MatCap texture upload and generation.
- `OBJParser.js` provides `OBJDoc`, used by `model/objLoader.js`.

These helpers are globals rather than ES modules, so script order is part of the runtime contract. `index.html` also loads `public/coi-serviceworker.js` first in the head. It supplies a service-worker fallback for cross-origin isolation on static hosts that cannot set the required response headers.

## Build, deployment, and tests

The project uses Vite. Public assets are copied to the build output, and `vite.config.js` uses a relative base path so the resulting `dist/` directory can be hosted at a domain root or under a subdirectory.

Common commands:

```sh
npm install
npm run dev             # Vite development server on port 3000
npm test                # Node test suite
npm run build           # production build in dist/
npm run build:convert   # build converter output; requires Bun and converter source
```

The development and preview servers send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. These headers are needed by converter operations that use ffmpeg. A production host should send the same headers. When the host cannot set them, `coi-serviceworker.js` attempts to provide cross-origin isolation through a service worker; this requires HTTPS (or localhost) and service-worker support.

The Node test suite covers pure parameter and geometry logic, file-format selection, image/text input handling, saved-MatCap storage, converter-adapter behavior, converter loading, helper-script assumptions, and page layout constraints. WebGPU rendering and browser-specific behavior require a browser with WebGPU support and are not exercised by the Node tests alone.
