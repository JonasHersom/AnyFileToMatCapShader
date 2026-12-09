// Regression test: genmipmap.js declares generateMipmap with `const`, so it is NOT a property of
// globalThis. The app must use the bare name. This loads the real file as a classic script.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

vm.runInThisContext(fs.readFileSync(new URL('../public/lib/genmipmap.js', import.meta.url), 'utf8'));
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 4, COPY_DST: 2, RENDER_ATTACHMENT: 16 };

const { createTextureFromBitmap } = await import('../src/matcap/matcapTexture.js');

test('premise: generateMipmap is visible to modules but is not on globalThis', () => {
  assert.equal(typeof globalThis.generateMipmap, 'undefined');
  assert.equal(vm.runInThisContext('typeof generateMipmap'), 'function');
});

test('createTextureFromBitmap finds the helpers of the classic script', () => {
  const created = [];
  const device = {
    createTexture: (d) => { created.push(d); return { descriptor: d, mipLevelCount: d.mipLevelCount }; },
    queue: { copyExternalImageToTexture() {} },
  };
  // generateMipmap would create shader modules and passes: give it a device that records the call
  let calledWith = null;
  device.createShaderModule = () => { calledWith = 'shader'; throw new Error('stop here: generateMipmap really ran'); };
  assert.throws(() => createTextureFromBitmap(device, { width: 512, height: 256 }), /generateMipmap really ran/);
  assert.equal(calledWith, 'shader');
  assert.deepEqual(created[0].size, [512, 256]);
  assert.equal(created[0].mipLevelCount, 10);    // 1 + log2(512)
  assert.equal(created[0].format, 'rgba8unorm');
});
