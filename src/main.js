import { initWebGPU, resizeCanvasToDisplaySize } from './gpu/device.js';
import { createRenderer } from './renderer/renderer.js';
import { createFirstPersonInput } from './input/firstPersonInput.js';
import { createFlyCamera } from './camera/flyCamera.js';
import { loadObjFromUrl, parseObj } from './model/objLoader.js';
import { createSphereMesh } from './model/primitives.js';
import { uploadMesh } from './model/gpuMesh.js';
import { MODELS } from './models.js';
import { MATCAPS } from './matcaps.js';
import { loadMatCapTexture } from './matcap/matcapTexture.js';
import { createMatCapGenerator } from './matcap/generateMatCap.js';
import { DEFAULT_PARAMS, PARAM_SPECS } from './matcap/params.js';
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

  async function chooseMatCap(id) {
    const matcap = MATCAPS.find(m => m.id === id);
    cancelMatCapJob();                // a conversion that is still running must not replace this choice
    const request = ++latestMatCapRequest;
    try {
      let texture = matcapTextures.get(id);
      if (!texture) {
        texture = await loadMatCapTexture(device, matcap.url);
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
  const params = { ...DEFAULT_PARAMS };
  let showingGenerated = false;
  let matcapJob = 0;                  // id of the newest job, older ones are ignored when they finish
  let matcapAbort = null;
  let previewUrl = null;

  function setPreview(url) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = url;
    ui.setPreview(url);
  }

  function showGenerated() {
    renderer.setMatCap(generator.texture);
    currentMatCapId = null;
    showingGenerated = true;
    latestMatCapRequest++;            // an unfinished built-in MatCap download must not replace it
    ui.selectMatCap(null);
    ui.showGeneratedControls(true);
    ui.showUseGenerated(false);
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
      generator.render(params);
      setPreview(image.previewUrl);
      const how = image.converted ? ' (converted first)' : '';
      image = null;                    // the preview owns its url now
      showGenerated();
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

  ui.setControls(PARAM_SPECS, params, (key, value) => {
    params[key] = value;
    if (showingGenerated) generator.render(params);   // one 512x512 draw, no debouncing needed
  });
  ui.onResetParams(() => {
    Object.assign(params, DEFAULT_PARAMS);
    ui.setControlValues(params);
    if (showingGenerated) generator.render(params);
  });
  ui.onMatCapFile(makeMatCapFrom);
  ui.onUseGenerated(() => {
    if (!generator.hasSource) return;
    generator.render(params);
    showGenerated();
  });

  ui.setMatCaps(MATCAPS);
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
    renderer.render(camera.viewMatrix());
    ui.fps.tick(dt);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main();
