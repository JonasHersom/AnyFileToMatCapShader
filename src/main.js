import { initWebGPU, resizeCanvasToDisplaySize } from './gpu/device.js';
import { createRenderer } from './renderer/renderer.js';
import { createFirstPersonInput } from './input/firstPersonInput.js';
import { createFlyCamera } from './camera/flyCamera.js';
import { loadObjFromUrl, parseObj } from './model/objLoader.js';
import { createSphereMesh } from './model/primitives.js';
import { uploadMesh } from './model/gpuMesh.js';
import { MODELS } from './models.js';
import { MATCAPS } from './matcaps.js';
import { loadMatCapTexture, loadMatCapTextureFromBlob } from './matcap/matcapTexture.js';
import { openSavedMatCaps, uniqueName } from './matcap/savedMatCaps.js';
import { createMatCapGenerator } from './matcap/generateMatCap.js';
import { createMatCapPreview } from './matcap/matcapPreview.js';
import { DEFAULT_PARAMS, PARAM_SPECS, PRESETS, TABS, applyPreset, wrapDegrees } from './matcap/params.js';
import { fileToImage } from './imageSource/toImage.js';
import { fileToObjText } from './imageSource/toObj.js';
import { createUi } from './ui/panel.js';

const FLY_HINT = 'Click the canvas to fly: mouse to look, W A S D to move, Space / Shift for up / down, Esc to release.';

async function main() {
  const ui = createUi();

  let gpu;
  try {
    gpu = await initWebGPU(ui.canvas);
  } catch (error) {
    ui.status.error(error.message);
    return;
  }
  const { device } = gpu;

  const renderer = createRenderer({ ...gpu, canvas: ui.canvas });
  const input = createFirstPersonInput(ui.canvas);
  const camera = createFlyCamera(input);
  ui.onResetCamera(() => camera.reset());

  // showing a model 
  let currentModelId = null;
  let uploaded = null;   // the last uploaded model { name, mesh }, so it can be selected again
  let latestRequest = 0;
  let modelAbort = null;

  // Loads a mesh and shows it. Returns the mesh, or null if loading failed or a newer request
  // replaced this one (the user clicked on another model while this one was still loading).
  // loadMesh({ signal, report }) may use `signal` to stop early and `report(text)` for the status line.
  async function showModel(label, loadMesh) {
    const request = ++latestRequest;
    modelAbort?.abort();
    const abort = new AbortController();
    modelAbort = abort;
    const report = (text) => { if (request === latestRequest) ui.status.show(text); };

    report(`Loading ${label}…`);
    try {
      const mesh = await loadMesh({ signal: abort.signal, report });
      if (request !== latestRequest) return null;
      renderer.setMesh(uploadMesh(device, mesh));
      camera.reset();
      ui.status.show(`${label}: ${mesh.indices.length / 3} triangles. ${FLY_HINT}`, { hideAfterMs: 8000 });
      return mesh;
    } catch (error) {
      if (request === latestRequest) ui.status.error(`Could not load ${label}: ${error.message}`);
      return null;
    }
  }

  const loadBuiltIn = (model) => model.builtin === 'sphere' ? createSphereMesh() : loadObjFromUrl(model.url);

  async function chooseModel(id) {
    const model = MODELS.find(m => m.id === id);
    const loaded = id === ui.UPLOAD_ID
      ? await showModel(uploaded.name, () => uploaded.mesh)
      : await showModel(model.name, () => loadBuiltIn(model));
    if (loaded) currentModelId = id;
    else ui.selectModel(currentModelId);   // loading failed: the select shows what is on screen
  }

  // showing a MatCap: a built-in one, or the one generated from the user's file
  const matcapTextures = new Map();   // id -> GPUTexture, so switching back and forth does not download again
  let currentMatCapId = null;         // null while the generated MatCap is on screen
  let latestMatCapRequest = 0;
  let matcapFailed = false;

  // the MatCaps the user saved: id -> { id, name, blob, url }
  const savedMatCaps = new Map();
  let savedStore = null;

  function showSavedMatCaps() {
    ui.setSavedMatCaps([...savedMatCaps.values()]);
    ui.selectMatCap(currentMatCapId);
  }

  function addSavedMatCap(record) {
    savedMatCaps.set(record.id, { ...record, url: URL.createObjectURL(record.blob) });
  }

  async function chooseMatCap(id) {
    const matcap = MATCAPS.find(m => m.id === id) ?? savedMatCaps.get(id);
    if (!matcap) return;
    cancelMatCapJob();                // a conversion that is still running must not replace this choice
    const request = ++latestMatCapRequest;
    try {
      let texture = matcapTextures.get(id);
      if (!texture) {
        texture = matcap.blob
          ? await loadMatCapTextureFromBlob(device, matcap.blob)
          : await loadMatCapTexture(device, matcap.url);
        matcapTextures.set(id, texture);
      }
      if (request !== latestMatCapRequest) return;   // the user clicked on another MatCap meanwhile
      renderer.setMatCap(texture);
      currentMatCapId = id;
      showingGenerated = false;
      ui.selectMatCap(id);
      ui.showGeneratedControls(false);
      ui.showUseGenerated(generator.hasSource);
      if (matcapFailed) { ui.status.hide(); matcapFailed = false; }
    } catch (error) {
      if (request !== latestMatCapRequest) return;
      matcapFailed = true;
      ui.status.error(`Could not load MatCap ${matcap.name}: ${error.message}`);
      ui.selectMatCap(currentMatCapId);   // the picker shows what is on screen
    }
  }

  // generating a MatCap from any file 
  const generator = createMatCapGenerator(device);
  const preview = createMatCapPreview({ device, canvas: ui.previewCanvas, format: gpu.canvasFormat });
  const params = { ...DEFAULT_PARAMS };
  let showingGenerated = false;
  let sourceName = 'matcap';       // the file the MatCap was made from, for the name of the export
  let matcapDirty = false;         // params changed: the next frame redraws the MatCap
  let matcapJob = 0;                  // id of the newest job, older ones are ignored when they finish
  let matcapAbort = null;
  let previewUrl = null;

  function setPreview(url) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = url;
    ui.setPreview(url);
  }

  // Slider events, drags and presets only mark the MatCap as changed. The next frame draws it
  // once (one 512x512 pass and its mips) and updates the sphere preview, however many events
  // came in between.
  function requestMatCapRender() { matcapDirty = true; }

  function flushMatCap() {
    if (!matcapDirty || !showingGenerated) return;
    matcapDirty = false;
    generator.render(params);
    preview.draw(generator.texture);
  }

  function showGenerated() {
    renderer.setMatCap(generator.texture);
    currentMatCapId = null;
    showingGenerated = true;
    latestMatCapRequest++;            // an unfinished built-in MatCap download must not replace it
    ui.selectMatCap(null);
    ui.showGeneratedControls(true);
    ui.showUseGenerated(false);
    requestMatCapRender();            // draws the sphere preview too
  }

  function cancelMatCapJob() {
    matcapJob++;
    matcapAbort?.abort();
    matcapAbort = null;
    ui.setBusy(false);
  }

  async function makeMatCapFrom(file) {
    cancelMatCapJob();
    const job = matcapJob;
    const abort = new AbortController();
    matcapAbort = abort;
    const report = (text) => { if (job === matcapJob) ui.status.show(text); };

    ui.setBusy(true);
    report(`Reading ${file.name}…`);
    let image = null;
    try {
      image = await fileToImage(file, { signal: abort.signal, onStatus: report });
      if (job !== matcapJob) return;   // replaced while converting, `finally` frees the image

      report('Generating the MatCap…');
      generator.setSource(image.bitmap);
      image.bitmap.close();            // the GPU has its own copy now
      setPreview(image.previewUrl);
      sourceName = file.name.replace(/\.[^.]*$/, '') || 'matcap';
      const how = image.renderedAsText ? ' (the text, drawn as a page)' : image.converted ? ' (converted first)' : '';
      image = null;                    // the preview owns its url now
      showGenerated();
      flushMatCap();                   // the user should not see the old sphere for a frame
      ui.status.show(`MatCap made from ${file.name}${how}.`, { hideAfterMs: 5000 });
    } catch (error) {
      if (job === matcapJob) ui.status.error(error.message);
    } finally {
      if (image) {
        image.bitmap.close();
        URL.revokeObjectURL(image.previewUrl);
      }
      if (job === matcapJob) {
        matcapAbort = null;
        ui.setBusy(false);
      }
    }
  }

  ui.setControls(TABS, PARAM_SPECS, params, DEFAULT_PARAMS, (key, value) => {
    params[key] = value;
    requestMatCapRender();
  });
  ui.setPresets(PRESETS, (id) => {
    Object.assign(params, applyPreset(params, PRESETS.find(p => p.id === id)));
    ui.setControlValues(params);
    requestMatCapRender();
  });
  ui.onResetParams(() => {
    Object.assign(params, DEFAULT_PARAMS);
    ui.setControlValues(params);
    requestMatCapRender();
  });
  // dragging the sphere preview turns the picture: sideways = yaw, up and down = pitch
  ui.onPreviewDrag((dx, dy) => {
    params.yaw = Math.round(wrapDegrees(params.yaw + dx) * 10) / 10;
    params.pitch = Math.round(wrapDegrees(params.pitch + dy) * 10) / 10;
    ui.setControlValues(params);
    requestMatCapRender();
  });
  ui.onSaveMatCap(async () => {
    try {
      flushMatCap();
      const blob = await generator.toPngBlob();
      const name = uniqueName(sourceName, [...savedMatCaps.values()].map(m => m.name));
      const record = await savedStore.add(name, blob);
      addSavedMatCap(record);
      showSavedMatCaps();
      const note = savedStore.persistent ? '' : ' This browser does not allow storing it, so it is only kept until you close the page.';
      ui.status.show(`Saved "${name}" to the MatCap menu.${note}`, { hideAfterMs: savedStore.persistent ? 4000 : 9000 });
    } catch (error) {
      ui.status.error(`Could not save the MatCap: ${error.message}`);
    }
  });
  ui.onSavedMatCapDeleted(async (id) => {
    const matcap = savedMatCaps.get(id);
    if (!matcap || !window.confirm(`Remove "${matcap.name}" from your saved MatCaps?`)) return;
    try {
      await savedStore.remove(id);
    } catch (error) {
      ui.status.error(`Could not remove the MatCap: ${error.message}`);
      return;
    }
    savedMatCaps.delete(id);
    URL.revokeObjectURL(matcap.url);
    const texture = matcapTextures.get(id);
    matcapTextures.delete(id);
    if (id !== currentMatCapId) texture?.destroy();   // the one on screen stays until another is chosen
    showSavedMatCaps();
  });
  ui.onExport(async () => {
    try {
      flushMatCap();
      const blob = await generator.toPngBlob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${sourceName}-matcap.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (error) {
      ui.status.error(`Could not export the MatCap: ${error.message}`);
    }
  });
  ui.onMatCapFile(makeMatCapFrom);
  ui.onUseGenerated(() => {
    if (!generator.hasSource) return;
    showGenerated();
  });

  ui.setMatCaps(MATCAPS);
  savedStore = await openSavedMatCaps();
  try {
    for (const record of await savedStore.list()) addSavedMatCap(record);
    showSavedMatCaps();
  } catch (error) {
    ui.status.error(`Could not read your saved MatCaps: ${error.message}`);
  }
  ui.onMatCapChosen(chooseMatCap);
  await chooseMatCap(MATCAPS[0].id);   // before the first model, so its status message is the last one shown

  ui.setModels(MODELS);
  ui.onModelChosen(chooseModel);
  ui.onModelFile(async (file) => {
    const mesh = await showModel(file.name, async ({ signal, report }) => {
      const text = await fileToObjText(file, { signal, onStatus: report });
      report(`Reading ${file.name}…`);
      return parseObj(text);
    });
    if (!mesh) return;
    uploaded = { name: file.name, mesh };
    currentModelId = ui.UPLOAD_ID;
    ui.setUploadedModel(file.name);
  });

  ui.selectModel(MODELS[0].id);
  await chooseModel(MODELS[0].id);

  let last = null;   // the first frame has no previous frame, so its dt is 0
  function frame(now) {
    const dt = last === null ? 0 : Math.max(0, (now - last) / 1000);
    last = now;

    if (resizeCanvasToDisplaySize(ui.canvas)) renderer.resize();
    camera.update(dt);
    flushMatCap();                    // before the model is drawn, so it uses this frame's MatCap
    renderer.render(camera.viewMatrix());
    ui.fps.tick(dt);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main();
