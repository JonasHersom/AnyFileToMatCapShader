// Responsibility: turn any image into a MatCap texture. It owns ONE output texture that never
// changes identity, so the renderer binds it once and moving a slider is just render(params).
// It takes an ImageBitmap (not convert's FileData) and knows nothing about the renderer.
//
// generateMipmap() and numMipLevels() come from genmipmap.js (classic <script>), used by their
// bare names, see the note in matcapTexture.js.

import shaderCode from './matcapGenerate.wgsl?raw';
import { createPipeline } from '../gpu/pipeline.js';
import { createUniformBuffer } from '../gpu/buffers.js';
import { createTextureFromBitmap } from './matcapTexture.js';
import { DEFAULT_PARAMS, PARAM_FLOATS, packParams } from './params.js';

const FORMAT = 'rgba8unorm';   // not an -srgb format: the whole app stays in one (non-sRGB) colour space

// The image drawn on white. Transparent pixels (SVG, PNG) must end up white, not black, and
// doing it before the mip chain is built keeps transparent areas from darkening the blur.
function flattenOnWhite(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, bitmap.width, bitmap.height);
  context.drawImage(bitmap, 0, 0);
  return canvas;
}

export function createMatCapGenerator(device, size = 512) {
  const mipCount = numMipLevels(size, size);
  const texture = device.createTexture({
    size: [size, size],
    format: FORMAT,
    mipLevelCount: mipCount,
    // COPY_SRC: toPngBlob() reads the picture back
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  const outputView = texture.createView({ baseMipLevel: 0, mipLevelCount: 1 });

  const pipeline = createPipeline(device, { shader: shaderCode, format: FORMAT, topology: 'triangle-strip' });
  const uniforms = createUniformBuffer(device, PARAM_FLOATS);
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    // The picture wraps around the sphere, so it must also wrap in the sampler: u repeats (the
    // seam at the back of the sphere is then filtered like any other place), v stops at the poles.
    addressModeU: 'repeat',
    addressModeV: 'clamp-to-edge',
  });

  let source = null;       // GPUTexture of the image, with mips
  let sourceMips = 1;
  let sourceAspect = 1;    // height / width of the image, for square pixels when pixelating
  let bindGroup = null;

  return {
    // stable object: the renderer binds it once
    texture,

    get hasSource() { return source !== null; },

    // Uploads the image (with mips) and remembers it. The bitmap is not kept, the caller may close it.
    setSource(bitmap) {
      const next = createTextureFromBitmap(device, flattenOnWhite(bitmap));
      source?.destroy();
      source = next;
      sourceMips = next.mipLevelCount;
      sourceAspect = next.height / next.width;
      bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniforms.buffer } },
          { binding: 1, resource: source.createView() },
          { binding: 2, resource: sampler },
        ],
      });
    },

    // Redraws `texture` in place, then rebuilds its mip chain. One 512x512 draw is cheap, so
    // calling this on every slider event is fine.
    render(params = DEFAULT_PARAMS) {
      if (!bindGroup) throw new Error('setSource() must be called before render().');
      uniforms.set(0, packParams(params, sourceMips, sourceAspect, size));
      uniforms.upload();

      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: outputView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(4);
      pass.end();
      device.queue.submit([encoder.finish()]);

      generateMipmap(device, texture);
    },

    // The MatCap as a PNG (size x size, the picture the renderer looks up). Call render() first.
    async toPngBlob() {
      const bytesPerRow = size * 4;
      if (bytesPerRow % 256 !== 0) throw new Error('The MatCap size must be a multiple of 64 pixels to be read back.');
      const buffer = device.createBuffer({
        size: bytesPerRow * size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture, mipLevel: 0 }, { buffer, bytesPerRow, rowsPerImage: size }, [size, size]);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const pixels = new Uint8ClampedArray(buffer.getMappedRange().slice(0));
      buffer.unmap();
      buffer.destroy();

      const canvas = new OffscreenCanvas(size, size);
      canvas.getContext('2d').putImageData(new ImageData(pixels, size, size), 0, 0);
      return canvas.convertToBlob({ type: 'image/png' });
    },
  };
}
