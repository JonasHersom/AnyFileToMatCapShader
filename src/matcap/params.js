// Responsibility: the numbers that describe how a MatCap is generated (what the panel edits),
// the presets, and how it all is packed for the GPU. Pure functions, no WebGPU and no DOM, so
// they can be tested in Node.

export const DEFAULT_PARAMS = {
  // -- Image: how the picture sits on the sphere --
  yaw: 0.0,               // degrees, turns the sphere around its vertical axis (+ moves the picture to the right)
  pitch: 0.0,             // degrees, tilts the sphere towards the viewer (+ moves the picture down)
  roll: 0.0,              // degrees, turns the sphere in the screen plane (+ counter-clockwise)
  tilesX: 2,              // how many times the picture is repeated around the equator. 2 = the whole
                          // picture on the front half and a copy on the back, 1 = once around
  tilesY: 1,              // how many times it is repeated from pole to pole
  blur: 0.0,              // 0..1, how far down the source's mip chain the image is read (on top of the automatic level)
  sharpen: 0.0,           // 0..2, unsharp mask
  pixelate: 0.0,          // 0..1, 0 = off, 1 = very coarse pixels

  // -- Color: applied to the picture before it is lit --
  brightness: 0.0,        // -1..1, added
  contrast: 1.0,          // 0..2, 1 = unchanged
  saturation: 1.0,        // 0..2, 0 = grey
  hue: 0.0,               // degrees

  // -- Light --
  lightAzimuth: -35.0,    // degrees, 0 = from the viewer, negative = from the left
  lightElevation: 40.0,   // degrees, 0 = from the side, 90 = from above
  Le: 1.0,                // emitted radiance of the light
  La: 0.2,                // ambient radiance

  // -- Material (Phong, as in worksheet 4/5) --
  kd: 0.8,                // diffuse reflectance
  ks: 0.4,                // specular reflectance
  shininess: 40.0,        // Phong exponent
};

export const TABS = [
  { id: 'image', label: 'Image' },
  { id: 'color', label: 'Color' },
  { id: 'light', label: 'Light' },
  { id: 'material', label: 'Material' },
];

// What the panel builds its sliders and number fields from, grouped by tab.
export const PARAM_SPECS = [
  { tab: 'image', key: 'yaw', label: 'Turn (°)', min: -180, max: 180, step: 1 },
  { tab: 'image', key: 'pitch', label: 'Tilt (°)', min: -180, max: 180, step: 1 },
  { tab: 'image', key: 'roll', label: 'Roll (°)', min: -180, max: 180, step: 1 },
  { tab: 'image', key: 'tilesX', label: 'Repeat around', min: 1, max: 8, step: 1 },
  { tab: 'image', key: 'tilesY', label: 'Repeat up / down', min: 1, max: 8, step: 1 },
  { tab: 'image', key: 'blur', label: 'Blur', min: 0, max: 1, step: 0.01 },
  { tab: 'image', key: 'sharpen', label: 'Sharpen', min: 0, max: 2, step: 0.01 },
  { tab: 'image', key: 'pixelate', label: 'Pixelate', min: 0, max: 1, step: 0.01 },

  { tab: 'color', key: 'brightness', label: 'Brightness', min: -1, max: 1, step: 0.01 },
  { tab: 'color', key: 'contrast', label: 'Contrast', min: 0, max: 2, step: 0.01 },
  { tab: 'color', key: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.01 },
  { tab: 'color', key: 'hue', label: 'Hue (°)', min: -180, max: 180, step: 1 },

  { tab: 'light', key: 'lightAzimuth', label: 'Light azimuth (°)', min: -180, max: 180, step: 1 },
  { tab: 'light', key: 'lightElevation', label: 'Light elevation (°)', min: -90, max: 90, step: 1 },
  { tab: 'light', key: 'Le', label: 'Light intensity', min: 0, max: 2, step: 0.01 },
  { tab: 'light', key: 'La', label: 'Ambient', min: 0, max: 1, step: 0.01 },

  { tab: 'material', key: 'kd', label: 'Diffuse (kd)', min: 0, max: 1.5, step: 0.01 },
  { tab: 'material', key: 'ks', label: 'Specular (ks)', min: 0, max: 1.5, step: 0.01 },
  { tab: 'material', key: 'shininess', label: 'Shininess', min: 1, max: 200, step: 1 },
];

// ---- presets ----

// How the sphere sits: a preset never moves it, so choosing "Glossy" does not undo your turning.
export const ORIENTATION_KEYS = ['yaw', 'pitch', 'roll', 'tilesX', 'tilesY'];

// A preset lists only what it changes, everything else goes back to the default.
export const PRESETS = [
  { id: 'default', name: 'Default', values: {} },
  { id: 'clay', name: 'Clay', values: { kd: 0.95, ks: 0.0, La: 0.3 } },
  { id: 'glossy', name: 'Glossy', values: { kd: 0.7, ks: 0.95, shininess: 90 } },
  { id: 'metal', name: 'Metal', values: { kd: 0.25, ks: 1.2, shininess: 25, La: 0.15, contrast: 1.2 } },
  { id: 'unlit', name: 'Unlit', values: { La: 1.0, kd: 0.0, ks: 0.0 } },
  { id: 'soft', name: 'Soft', values: { blur: 0.5, ks: 0.1, kd: 0.7, La: 0.35 } },
  { id: 'noir', name: 'Noir', values: { saturation: 0.0, contrast: 1.35, ks: 0.6, shininess: 70 } },
  { id: 'pixel', name: 'Pixel', values: { pixelate: 0.6, ks: 0.15 } },
];

// The params after choosing `preset`: the defaults plus what the preset changes, with the
// current orientation kept.
export function applyPreset(current, preset) {
  const kept = {};
  for (const key of ORIENTATION_KEYS) kept[key] = current[key] ?? DEFAULT_PARAMS[key];
  return { ...DEFAULT_PARAMS, ...preset.values, ...kept };
}

// ---- maths ----

const RADIANS = Math.PI / 180;

// -180..180 (so that dragging round and round never ends up with 5000 degrees)
export function wrapDegrees(degrees) {
  return ((degrees + 180) % 360 + 360) % 360 - 180;
}

// Unit vector towards the light in VIEW space (x right, y up, z towards the viewer).
// azimuth 0 / elevation 0 is a light right behind the viewer's head.
export function lightDirection(azimuthDegrees, elevationDegrees) {
  const azimuth = azimuthDegrees * RADIANS;
  const elevation = elevationDegrees * RADIANS;
  return [
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
    Math.cos(elevation) * Math.cos(azimuth),
  ];
}

const mul3 = (a, b) => {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
};
const transpose3 = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

// Row-major 3x3 matrices.
const rotX = (a) => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const rotY = (a) => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
const rotZ = (a) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];

// How the sphere is turned: first around its own vertical axis (yaw), then tilted towards the
// viewer (pitch), then rolled in the screen plane (roll). Maps picture space to view space.
export function sphereRotation(yawDegrees, pitchDegrees, rollDegrees) {
  return mul3(rotZ(rollDegrees * RADIANS), mul3(rotX(pitchDegrees * RADIANS), rotY(yawDegrees * RADIANS)));
}

// The 9 numbers (row-major) the shader multiplies a VIEW-space normal with, to find the point of
// the picture sphere that lies there: the inverse (= transpose) of sphereRotation.
export function viewToPictureRows(yawDegrees, pitchDegrees, rollDegrees) {
  return transpose3(sphereRotation(yawDegrees, pitchDegrees, rollDegrees));
}

// Pixelate 0 = off. Otherwise the number of pixels across one repeat of the picture, from 512
// (slider just above 0, hardly visible) down to 4 (slider at 1).
export function pixelCells(pixelate) {
  const p = Math.min(Math.max(pixelate, 0), 1);
  return p === 0 ? 0 : 512 * Math.pow(4 / 512, p);
}

export const PARAM_FLOATS = 32;   // 128 bytes

// The 32 floats (128 bytes) of `struct Params` in matcapGenerate.wgsl, in that order:
//   0-3   light (xyz, w unused)
//   4-7   row 0 of view->picture rotation (xyz, w unused)   8-11 row 1   12-15 row 2
//   16 kd | 17 ks | 18 shininess | 19 La | 20 Le | 21 lod (the blur) | 22 sharpen | 23 pixel cells
//   24 brightness | 25 contrast | 26 saturation | 27 hue (radians)
//   28 tilesX | 29 tilesY | 30 aspect (source height / width) | 31 pixel size (2 / output size)
// `mipCount` is the number of mip levels of the source texture: blur 1 adds the whole mip chain.
// `outputSize` is the width of the MatCap texture in pixels.
export function packParams(params, mipCount, aspect = 1, outputSize = 512) {
  const p = { ...DEFAULT_PARAMS, ...params };
  const [lx, ly, lz] = lightDirection(p.lightAzimuth, p.lightElevation);
  const rows = viewToPictureRows(p.yaw, p.pitch, p.roll);
  const blur = Math.min(Math.max(p.blur, 0), 1);
  return Float32Array.from([
    lx, ly, lz, 0,
    rows[0], rows[1], rows[2], 0,
    rows[3], rows[4], rows[5], 0,
    rows[6], rows[7], rows[8], 0,
    p.kd, p.ks, Math.max(p.shininess, 1), p.La,
    p.Le, blur * Math.max(mipCount - 1, 0), Math.min(Math.max(p.sharpen, 0), 4), pixelCells(p.pixelate),
    p.brightness, Math.max(p.contrast, 0), Math.max(p.saturation, 0), p.hue * RADIANS,
    Math.max(Math.round(p.tilesX), 1), Math.max(Math.round(p.tilesY), 1), aspect > 0 ? aspect : 1, 2 / outputSize,
  ]);
}
