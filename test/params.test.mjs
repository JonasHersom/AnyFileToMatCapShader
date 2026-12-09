import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARAMS, PARAM_SPECS, lightDirection, packParams } from '../src/matcap/params.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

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
    for (const el of [-90, -20, 0, 40, 90]) {
      close(Math.hypot(...lightDirection(az, el)), 1);
    }
  }
});

test('packParams matches the 48 bytes of struct Params in matcapGenerate.wgsl', () => {
  const packed = packParams({ ...DEFAULT_PARAMS, kd: 0.5, ks: 0.25, shininess: 10, La: 0.1, Le: 0.9, blur: 0.5 }, 11);
  assert.equal(packed.length, 12);
  assert.equal(packed.byteLength, 48);
  close(Math.hypot(packed[0], packed[1], packed[2]), 1);   // light.xyz
  assert.equal(packed[3], 0);                              // light.w
  assert.deepEqual([...packed.slice(4, 9)].map(v => +v.toFixed(4)), [0.5, 0.25, 10, 0.1, 0.9]);   // kd ks shininess La Le
  close(packed[9], 5);                                     // lod = blur * (mips - 1)
});

test('blur is clamped to 0..1 and a missing parameter falls back to its default', () => {
  assert.equal(packParams({ blur: 3 }, 5)[9], 4);
  assert.equal(packParams({ blur: -1 }, 5)[9], 0);
  assert.equal(packParams({}, 5)[4], Math.fround(DEFAULT_PARAMS.kd));   // stored as Float32
});

test('shininess never reaches 0 (pow(0, 0) is undefined in WGSL)', () => {
  assert.equal(packParams({ shininess: 0 }, 5)[6], 1);
});

test('every slider has a default inside its range', () => {
  for (const { key, min, max } of PARAM_SPECS) {
    assert.ok(key in DEFAULT_PARAMS, key);
    assert.ok(DEFAULT_PARAMS[key] >= min && DEFAULT_PARAMS[key] <= max, key);
  }
});
