import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PARAMS, PARAM_SPECS, TABS, PRESETS, ORIENTATION_KEYS, PARAM_FLOATS,
  lightDirection, packParams, viewToPictureRows, sphereRotation, wrapDegrees, pixelCells, applyPreset,
} from '../src/matcap/params.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);
const apply = (rows, [x, y, z]) => [0, 1, 2].map(r => rows[r * 3] * x + rows[r * 3 + 1] * y + rows[r * 3 + 2] * z);

test('light straight behind the viewer points along +z', () => {
  const [x, y, z] = lightDirection(0, 0);
  close(x, 0); close(y, 0); close(z, 1);
});

test('negative azimuth lights from the left, positive elevation from above', () => {
  const [x, y] = lightDirection(-35, 40);
  assert.ok(x < 0);
  assert.ok(y > 0);
});

test('the light direction is always a unit vector', () => {
  for (const az of [-180, -90, -35, 0, 45, 135, 180]) {
    for (const el of [-90, -20, 0, 40, 90]) close(Math.hypot(...lightDirection(az, el)), 1);
  }
});

// ---- turning the sphere ----

test('no turning is the identity', () => {
  const rows = viewToPictureRows(0, 0, 0);
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => close(rows[i], v));
});

test('every turn is a rotation (orthonormal, determinant 1)', () => {
  for (const [yaw, pitch, roll] of [[30, 0, 0], [0, 50, 0], [0, 0, 70], [33, -45, 120], [180, 90, -90]]) {
    const m = sphereRotation(yaw, pitch, roll);
    const rows = [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)];
    rows.forEach((a, i) => rows.forEach((b, j) => close(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], i === j ? 1 : 0)));
    close(m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]), 1);
  }
});

test('positive yaw moves the picture to the right, positive pitch down, positive roll counter-clockwise', () => {
  // the picture point that faces the viewer after the turn is viewToPicture * (0, 0, 1)
  // yaw 90: the point facing us is the one that was 90 degrees to the LEFT (-x), so the picture moved right
  const front = apply(viewToPictureRows(90, 0, 0), [0, 0, 1]);
  close(front[0], -1); close(front[1], 0); close(front[2], 0);
  // pitch 90: the picture's top pole faces us, so the picture moved down
  const pitched = apply(viewToPictureRows(0, 90, 0), [0, 0, 1]);
  close(pitched[1], 1);
  // roll 90 counter-clockwise: the screen's right (+x) shows the picture's -y... the picture's "up" went to the left
  const rolled = apply(viewToPictureRows(0, 0, 90), [-1, 0, 0]);   // what lies at the left of the screen
  close(rolled[1], 1);
});

test('the rotation undoes itself: sphereRotation times viewToPictureRows is the identity', () => {
  const m = sphereRotation(33, -45, 120);
  const rows = viewToPictureRows(33, -45, 120);
  const v = apply(rows, apply(m, [0.3, -0.5, 0.8124038]));
  close(v[0], 0.3); close(v[1], -0.5); close(v[2], 0.8124038);
});

test('wrapDegrees keeps angles in -180..180', () => {
  assert.equal(wrapDegrees(190), -170);
  assert.equal(wrapDegrees(-190), 170);
  assert.equal(wrapDegrees(720), 0);
  assert.equal(wrapDegrees(45), 45);
  assert.equal(wrapDegrees(-180), -180);
});

test('pixelate: 0 is off, then 512 pixels down to 4', () => {
  assert.equal(pixelCells(0), 0);
  close(pixelCells(1), 4);
  assert.ok(pixelCells(0.01) < 512 && pixelCells(0.01) > 400);
  assert.ok(pixelCells(0.5) < pixelCells(0.25));
  assert.equal(pixelCells(-3), 0);
});

// ---- the bytes for the GPU ----

test('packParams matches the 128 bytes of struct Params in matcapGenerate.wgsl', () => {
  const packed = packParams({
    ...DEFAULT_PARAMS, kd: 0.5, ks: 0.25, shininess: 10, La: 0.1, Le: 0.9, blur: 0.5,
    sharpen: 0.7, pixelate: 1, brightness: 0.2, contrast: 1.5, saturation: 0.3, hue: 90, tilesX: 3, tilesY: 2,
  }, 11, 1.5, 256);
  assert.equal(PARAM_FLOATS, 32);
  assert.equal(packed.length, 32);
  assert.equal(packed.byteLength, 128);
  close(Math.hypot(packed[0], packed[1], packed[2]), 1);                        // light.xyz
  assert.equal(packed[3], 0);
  [1, 0, 0].forEach((v, i) => close(packed[4 + i], v));                         // rot0 (no turning): identity rows
  [0, 1, 0].forEach((v, i) => close(packed[8 + i], v));
  [0, 0, 1].forEach((v, i) => close(packed[12 + i], v));
  assert.deepEqual([...packed.slice(16, 21)].map(v => +v.toFixed(4)), [0.5, 0.25, 10, 0.1, 0.9]);   // kd ks shininess La Le
  close(packed[21], 5);                                                         // lod = blur * (mips - 1)
  close(packed[22], 0.7);                                                       // sharpen
  close(packed[23], 4);                                                         // pixelate 1 -> 4 cells
  close(packed[24], 0.2); close(packed[25], 1.5); close(packed[26], 0.3);       // brightness contrast saturation
  close(packed[27], Math.PI / 2);                                               // hue in radians
  assert.deepEqual([...packed.slice(28, 31)], [3, 2, 1.5]);                     // tilesX tilesY aspect
  close(packed[31], 2 / 256);                                                   // size of one MatCap pixel
});

test('the turned rows are what the shader gets', () => {
  const packed = packParams({ yaw: 90 }, 5);
  const rows = viewToPictureRows(90, 0, 0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) close(packed[4 + r * 4 + c], rows[r * 3 + c]);
});

test('values are clamped and a missing parameter falls back to its default', () => {
  assert.equal(packParams({ blur: 3 }, 5)[21], 4);
  assert.equal(packParams({ blur: -1 }, 5)[21], 0);
  assert.equal(packParams({}, 5)[16], Math.fround(DEFAULT_PARAMS.kd));   // stored as Float32
  assert.equal(packParams({ sharpen: 99 }, 5)[22], 4);
  assert.equal(packParams({ contrast: -2, saturation: -1 }, 5)[25], 0);
  assert.equal(packParams({ tilesX: 0.2, tilesY: 2.6 }, 5)[28], 1);       // whole numbers, at least 1
  assert.equal(packParams({ tilesX: 0.2, tilesY: 2.6 }, 5)[29], 3);
  assert.equal(packParams({}, 5, 0)[30], 1);                              // a broken aspect becomes 1
});

test('shininess never reaches 0 (pow(0, 0) is undefined in WGSL)', () => {
  assert.equal(packParams({ shininess: 0 }, 5)[18], 1);
});

// ---- what the panel is built from ----

test('every control has a default inside its range, and belongs to a tab', () => {
  const tabIds = TABS.map(t => t.id);
  for (const { key, min, max, step, tab } of PARAM_SPECS) {
    assert.ok(key in DEFAULT_PARAMS, key);
    assert.ok(DEFAULT_PARAMS[key] >= min && DEFAULT_PARAMS[key] <= max, key);
    assert.ok(step > 0 && min < max, key);
    assert.ok(tabIds.includes(tab), `${key}: unknown tab ${tab}`);
  }
  for (const key of Object.keys(DEFAULT_PARAMS)) assert.ok(PARAM_SPECS.some(s => s.key === key), `${key} has no control`);
  for (const tab of tabIds) assert.ok(PARAM_SPECS.some(s => s.tab === tab), `tab ${tab} is empty`);
});

test('presets only name parameters that exist and stay inside the range of their control', () => {
  for (const preset of PRESETS) {
    for (const [key, value] of Object.entries(preset.values)) {
      const spec = PARAM_SPECS.find(s => s.key === key);
      assert.ok(spec, `${preset.id}: no control for ${key}`);
      assert.ok(value >= spec.min && value <= spec.max, `${preset.id}.${key} = ${value}`);
      assert.ok(!ORIENTATION_KEYS.includes(key), `${preset.id} must not move the sphere (${key})`);
    }
  }
  assert.equal(new Set(PRESETS.map(p => p.id)).size, PRESETS.length);
});

test('a preset resets everything it does not mention, but keeps how the sphere sits', () => {
  const current = { ...DEFAULT_PARAMS, yaw: 40, pitch: -20, roll: 5, tilesX: 3, tilesY: 2, blur: 0.9, hue: 50, kd: 0.1 };
  const result = applyPreset(current, PRESETS.find(p => p.id === 'glossy'));
  for (const key of ORIENTATION_KEYS) assert.equal(result[key], current[key], key);
  assert.equal(result.blur, DEFAULT_PARAMS.blur);
  assert.equal(result.hue, DEFAULT_PARAMS.hue);
  assert.equal(result.ks, 0.95);
  assert.equal(result.kd, 0.7);
  assert.deepEqual(applyPreset(current, PRESETS[0]), { ...DEFAULT_PARAMS, yaw: 40, pitch: -20, roll: 5, tilesX: 3, tilesY: 2 });
});
