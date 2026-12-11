// Responsibility: the DOM. Finds the elements of index.html and turns them into a small API
// (status line, fps counter, model list and upload, MatCap picker, file drop, the tabs with
// sliders and number fields, the sphere preview that can be dragged).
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
  const savedSection = byId('saved-matcaps');
  const savedGrid = byId('saved-matcap-grid');
  const useGeneratedButton = byId('use-generated-btn');
  const dropZone = byId('drop-zone');
  const fileInput = byId('file-input');
  const preview = byId('source-preview');
  const generatedControls = byId('generated-controls');
  const previewCanvas = byId('matcap-preview');
  const presetRow = byId('preset-row');
  const tabList = byId('matcap-tabs');
  const tabPanels = byId('matcap-tab-panels');
  const exportButton = byId('export-btn');
  const saveButton = byId('save-matcap-btn');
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

  // ---- MatCap picker: round thumbnails, the built-in ones and the ones the user saved ----
  let matcapChosenCallback = () => {};
  let savedDeletedCallback = () => {};
  let saveCallback = () => {};
  for (const grid of [matcapGrid, savedGrid]) {
    grid.addEventListener('click', (event) => {
      const remove = event.target.closest('button[data-delete-id]');
      if (remove) { savedDeletedCallback(remove.dataset.deleteId); return; }
      const button = event.target.closest('button[data-id]');
      if (button) matcapChosenCallback(button.dataset.id);
    });
  }
  saveButton.addEventListener('click', () => saveCallback());
  const thumbnails = () => [...matcapGrid.querySelectorAll('.matcap-thumb'), ...savedGrid.querySelectorAll('.matcap-thumb')];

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

  // ---- the controls of the generated MatCap ----
  const decimals = (step) => (step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step))));
  const controlInputs = new Map();   // key -> { slider, number, digits }
  let resetParamsCallback = () => {};
  let resetCameraCallback = () => {};
  let exportCallback = () => {};
  resetParamsButton.addEventListener('click', () => resetParamsCallback());
  resetCameraButton.addEventListener('click', () => resetCameraCallback());
  exportButton.addEventListener('click', () => exportCallback());

  // Dragging the sphere preview turns the sphere: the picture follows the pointer. The callback
  // gets the movement in degrees (what the surface under the pointer moved by).
  let dragCallback = () => {};
  let dragFrom = null;
  previewCanvas.addEventListener('pointerdown', (event) => {
    dragFrom = { x: event.clientX, y: event.clientY };
    previewCanvas.setPointerCapture(event.pointerId);
    previewCanvas.classList.add('is-dragging');
  });
  previewCanvas.addEventListener('pointermove', (event) => {
    if (!dragFrom) return;
    const radius = previewCanvas.getBoundingClientRect().width / 2;
    const toDegrees = 180 / Math.PI / radius;   // 1 radius of movement = 1 radian of turning
    dragCallback((event.clientX - dragFrom.x) * toDegrees, (event.clientY - dragFrom.y) * toDegrees);
    dragFrom = { x: event.clientX, y: event.clientY };
  });
  const endDrag = () => { dragFrom = null; previewCanvas.classList.remove('is-dragging'); };
  previewCanvas.addEventListener('pointerup', endDrag);
  previewCanvas.addEventListener('pointercancel', endDrag);

  function createThumbnail({ id, name, url }) {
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
  }

  function createControlRow({ key, label, min, max, step }, values, defaults, onChange) {
    const digits = decimals(step);
    const row = document.createElement('div');
    row.className = 'control-row';

    const head = document.createElement('div');
    head.className = 'control-head';
    const name = document.createElement('label');
    name.textContent = label;
    name.title = 'Double-click to reset this value';
    const number = document.createElement('input');
    Object.assign(number, { type: 'number', min, max, step, className: 'control-number' });
    number.setAttribute('aria-label', label);
    head.append(name, number);

    const slider = document.createElement('input');
    Object.assign(slider, { type: 'range', min, max, step });
    slider.setAttribute('aria-label', `${label} slider`);

    const show = (value) => {
      slider.value = value;
      number.value = Number(value).toFixed(digits);
    };
    const commit = (value) => {
      const clamped = Math.min(Math.max(value, min), max);
      show(clamped);
      onChange(key, clamped);
    };
    slider.addEventListener('input', () => commit(Number(slider.value)));
    number.addEventListener('input', () => {
      const value = number.valueAsNumber;
      if (Number.isFinite(value)) {   // "" and "-" are on the way to a number
        slider.value = Math.min(Math.max(value, min), max);
        onChange(key, Math.min(Math.max(value, min), max));
      }
    });
    number.addEventListener('change', () => {   // leaving the field: show what was really used
      const value = number.valueAsNumber;
      commit(Number.isFinite(value) ? value : Number(slider.value));
    });
    name.addEventListener('dblclick', () => commit(defaults[key]));

    show(values[key]);
    controlInputs.set(key, { show });
    row.append(head, slider);
    return row;
  }

  function selectTab(id) {
    for (const button of tabList.children) {
      const selected = button.dataset.tab === id;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    for (const panel of tabPanels.children) panel.hidden = panel.dataset.tab !== id;
  }

  tabList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-tab]');
    if (button) selectTab(button.dataset.tab);
  });
  tabList.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const buttons = [...tabList.children];
    const current = buttons.findIndex(b => b.getAttribute('aria-selected') === 'true');
    const next = buttons[(current + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
    selectTab(next.dataset.tab);
    next.focus();
  });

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
      matcapGrid.replaceChildren(...matcaps.map(createThumbnail));
    },

    // ---- the MatCaps the user saved: [{ id, name, url }]. Hidden while there are none. ----
    setSavedMatCaps(matcaps) {
      savedGrid.replaceChildren(...matcaps.map((matcap) => {
        const item = document.createElement('div');
        item.className = 'saved-item';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'saved-delete';
        remove.dataset.deleteId = matcap.id;
        remove.textContent = '×';
        remove.title = `Remove "${matcap.name}" from the menu`;
        remove.setAttribute('aria-label', remove.title);
        item.append(createThumbnail(matcap), remove);
        return item;
      }));
      savedSection.hidden = matcaps.length === 0;
    },
    onSaveMatCap(callback) { saveCallback = callback; },
    onSavedMatCapDeleted(callback) { savedDeletedCallback = callback; },

    // id = null: none of them is selected (the generated MatCap is on screen)
    selectMatCap(id) {
      for (const button of thumbnails()) {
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

    // tabs: [{ id, label }], specs: [{ tab, key, label, min, max, step }], values / defaults:
    // { [key]: number }, onChange(key, number)
    setControls(tabs, specs, values, defaults, onChange) {
      controlInputs.clear();
      tabList.replaceChildren(...tabs.map(({ id, label }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tab-button';
        button.dataset.tab = id;
        button.textContent = label;
        button.setAttribute('role', 'tab');
        return button;
      }));
      tabPanels.replaceChildren(...tabs.map(({ id }) => {
        const panel = document.createElement('div');
        panel.className = 'tab-panel';
        panel.dataset.tab = id;
        panel.setAttribute('role', 'tabpanel');
        panel.append(...specs.filter(spec => spec.tab === id).map(spec => createControlRow(spec, values, defaults, onChange)));
        return panel;
      }));
      selectTab(tabs[0].id);
    },

    setControlValues(values) {
      for (const [key, { show }] of controlInputs) show(values[key]);
    },

    // presets: [{ id, name }], onChoose(id)
    setPresets(presets, onChoose) {
      presetRow.replaceChildren(...presets.map(({ id, name }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'chip';
        button.textContent = name;
        button.addEventListener('click', () => onChoose(id));
        return button;
      }));
    },

    // the canvas the sphere preview is drawn into (matcap/matcapPreview.js)
    previewCanvas,
    onPreviewDrag(callback) { dragCallback = callback; },
    onExport(callback) { exportCallback = callback; },

    onResetParams(callback) { resetParamsCallback = callback; },

    // ---- camera ----
    onResetCamera(callback) { resetCameraCallback = callback; },
  };
}
