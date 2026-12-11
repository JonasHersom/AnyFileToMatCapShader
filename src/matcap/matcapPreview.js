// Responsibility: draw a MatCap texture into a small canvas as a round picture. This is what the
// panel shows as "your MatCap": the sphere that is looked up by the renderer, not the source
// image. Own canvas, own WebGPU context, shares the device. It does not know where the texture
// comes from.

import shaderCode from './matcapPreview.wgsl?raw';
import { createPipeline } from '../gpu/pipeline.js';

export function createMatCapPreview({ device, canvas, format, pixels = 512 }) {
  canvas.width = pixels;
  canvas.height = pixels;
  const context = canvas.getContext('webgpu');
  context.configure({ device, format, alphaMode: 'premultiplied' });

  const pipeline = createPipeline(device, { shader: shaderCode, format, topology: 'triangle-strip' });
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const bindGroups = new WeakMap();   // GPUTexture -> bind group

  return {
    canvas,

    // Draws `texture` (a MatCap, rgba8unorm). Call again whenever its contents changed.
    draw(texture) {
      let bindGroup = bindGroups.get(texture);
      if (!bindGroup) {
        bindGroup = device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: texture.createView() },
            { binding: 1, resource: sampler },
          ],
        });
        bindGroups.set(texture, bindGroup);
      }
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(4);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
