// Responsibility: the DOM. Finds the elements of index.html and turns them into a small API
// (status line, fps counter, model list and upload, MatCap picker, file drop, sliders, preview).
// It knows nothing about WebGPU, conversion or parameters: it reports what the user did through
// callbacks, and main.js decides what happens.

const UPLOAD_ID = '__upload__';

function byId(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`index.html has no element with id "${id}".`);
  return element;
}

export function createUi() {
  const canvas = byId('canvas');
  const statusBar = byId('status-bar');
  const fpsLabel = byId('fps-counter');
  const panel = byId('side-panel');
  const modelSelect = byId('model-select');
  const uploadButton = byId('model-upload-btn');
  const modelFileInput = byId('model-file-input');
  const matcapGrid = byId('matcap-grid');
  const useGeneratedButton = byId('use-generated-btn');
  const dropZone = byId('drop-zone');
  const fileInput = byId('file-input');
  const preview = byId('source-preview');
  const generatedControls = byId('generated-controls');
  const sliders = byId('matcap-sliders');
  const resetParamsButton = byId('reset-params-btn');
  const resetCameraButton = byId('reset-camera-btn');

  // a phone has little room: start with the panel closed
  if (window.matchMedia('(max-width: 720px)').matches) panel.open = false;

  // ---- status line ----
  let hideTimer = 0;
  const status = {
    show(text, { error = false, hideAfterMs = 0 } = {}) {
      clearTimeout(hideTimer);
      statusBar.textContent = text;
      statusBar.classList.remove('hidden');
      statusBar.classList.toggle('is-error', error);
      if (hideAfterMs > 0) hideTimer = setTimeout(status.hide, hideAfterMs);
    },
    error(text) { status.show(text, { error: true }); },
    hide() { statusBar.classList.add('hidden'); },
  };

  // ---- fps counter: call tick(dt) every frame, the label updates twice a second ----
  let frames = 0;
  let elapsed = 0;
  const fps = {
    tick(dt) {
      frames++;
      elapsed += dt;
      if (elapsed < 0.5) return;
      fpsLabel.textContent = `${Math.round(frames / elapsed)} fps`;
      frames = 0;
      elapsed = 0;
    },
  };

  // ---- MatCap picker: a grid of round thumbnails ----
  let matcapChosenCallback = () => {};
  matcapGrid.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-id]');
    if (button) matcapChosenCallback(button.dataset.id);
  });

  let useGeneratedCallback = () => {};
  useGeneratedButton.addEventListener('click', () => useGeneratedCallback());

  // ---- a file for the MatCap: click, keyboard, or drop anywhere on the page ----
  let matcapFileCallback = () => {};
  const hasFiles = (event) => event.dataTransfer?.types?.includes('Files');

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileInput.value = '';   // so that choosing the same file again fires another change event
    if (file) matcapFileCallback(file);
  });

  let dragDepth = 0;   // dragenter / dragleave also fire for every child element
  const setDragging = (on) => {
    document.body.classList.toggle('is-dragging', on);
    dropZone.classList.toggle('drag-over', on);
  };
  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    setDragging(true);
  });
  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();   // without this the browser would not allow a drop (and would open the file)
    event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDragging(false);
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) matcapFileCallback(file);
  });

  // ---- sliders of the generated MatCap ----
  const decimals = (step) => (step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step))));
  const sliderInputs = new Map();   // key -> { input, output, decimals }
  let resetParamsCallback = () => {};
  let resetCameraCallback = () => {};
  resetParamsButton.addEventListener('click', () => resetParamsCallback());
  resetCameraButton.addEventListener('click', () => resetCameraCallback());

  return {
    canvas,
    status,
    fps,
    UPLOAD_ID,

    // ---- models ----
    setModels(models) {
      modelSelect.replaceChildren(...models.map(({ id, name }) => new Option(name, id)));
    },

    selectModel(id) { modelSelect.value = id; },

    // adds (or renames) the entry for the file the user uploaded and selects it
    setUploadedModel(fileName) {
      let option = [...modelSelect.options].find(o => o.value === UPLOAD_ID);
      if (!option) {
        option = new Option('', UPLOAD_ID);
        modelSelect.append(option);
      }
      option.textContent = `Uploaded: ${fileName}`;
      modelSelect.value = UPLOAD_ID;
    },

    onModelChosen(callback) {
      modelSelect.addEventListener('change', () => callback(modelSelect.value));
    },

    onModelFile(callback) {
      uploadButton.addEventListener('click', () => modelFileInput.click());
      modelFileInput.addEventListener('change', () => {
        const file = modelFileInput.files[0];
        modelFileInput.value = '';
        if (file) callback(file);
      });
    },

    // ---- built-in MatCaps: matcaps is [{ id, name, url }] ----
    setMatCaps(matcaps) {
      matcapGrid.replaceChildren(...matcaps.map(({ id, name, url }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'matcap-thumb';
        button.dataset.id = id;
        button.title = name;
        button.setAttribute('aria-label', name);
        const image = document.createElement('img');
        image.src = url;
        image.alt = '';
        image.draggable = false;
        button.append(image);
        return button;
      }));
    },

    // id = null: none of them is selected (the generated MatCap is on screen)
    selectMatCap(id) {
      for (const button of matcapGrid.children) {
        const selected = button.dataset.id === id;
        button.classList.toggle('is-selected', selected);
        button.setAttribute('aria-pressed', String(selected));
      }
    },

    onMatCapChosen(callback) { matcapChosenCallback = callback; },

    // ---- the generated MatCap ----
    onMatCapFile(callback) { matcapFileCallback = callback; },

    setBusy(busy) {
      dropZone.classList.toggle('is-busy', busy);
      dropZone.setAttribute('aria-busy', String(busy));
    },

    // url = null hides the preview
    setPreview(url) {
      if (url) preview.src = url;
      else preview.removeAttribute('src');
      preview.hidden = !url;
    },

    showGeneratedControls(visible) { generatedControls.hidden = !visible; },

    // the button that brings the generated MatCap back after a built-in one was chosen
    showUseGenerated(visible) { useGeneratedButton.hidden = !visible; },
    onUseGenerated(callback) { useGeneratedCallback = callback; },

    // specs: [{ key, label, min, max, step }], values: { [key]: number }, onChange(key, number)
    setControls(specs, values, onChange) {
      sliderInputs.clear();
      sliders.replaceChildren(...specs.map(({ key, label, min, max, step }) => {
        const row = document.createElement('div');
        row.className = 'control-row';
        const wrapper = document.createElement('label');
        const head = document.createElement('span');
        head.className = 'control-head';
        const name = document.createElement('span');
        name.textContent = label;
        const output = document.createElement('output');
        head.append(name, output);
        const input = document.createElement('input');
        Object.assign(input, { type: 'range', min, max, step, value: values[key] });
        const digits = decimals(step);
        const update = () => { output.textContent = Number(input.value).toFixed(digits); };
        input.addEventListener('input', () => {
          update();
          onChange(key, Number(input.value));
        });
        update();
        sliderInputs.set(key, { input, update });
        wrapper.append(head, input);
        row.append(wrapper);
        return row;
      }));
    },

    setControlValues(values) {
      for (const [key, { input, update }] of sliderInputs) {
        input.value = values[key];
        update();
      }
    },

    onResetParams(callback) { resetParamsCallback = callback; },

    // ---- camera ----
    onResetCamera(callback) { resetCameraCallback = callback; },
  };
}
