// Responsibility: draw one mesh, shaded with one MatCap, to the canvas. It owns the pipeline,
// the uniform buffer, the sampler and the depth texture. It does not load models or images and
// does not read input: it is given a mesh (setMesh), a MatCap texture (setMatCap) and a camera
// (view matrix, render).

import shaderCode from './matcap.wgsl?raw';
import { beginFrame, createDepthTexture } from '../gpu/device.js';
import { createUniformBuffer } from '../gpu/buffers.js';
import { createPipeline, POS_NORMAL_LAYOUT } from '../gpu/pipeline.js';
import { mat4, mult, flatten, normalMatrix } from '../math/mv.js';
import { perspectiveWebGPU, fitToUnitBox } from '../math/transforms.js';

const FOV_DEGREES = 60.0;
const NEAR = 0.05;
const FAR = 200.0;
const BACKGROUND = [0.13, 0.14, 0.17, 1.0];

// uniform layout (floats): 0-15 mvp | 16-31 modelView | 32-47 normalMat
const UNIFORM_FLOATS = 48;

export function createRenderer({ device, context, canvas, canvasFormat }) {
  const pipeline = createPipeline(device, {
    shader: shaderCode,
    buffers: [POS_NORMAL_LAYOUT],
    format: canvasFormat,
    depth: true,
  });
  const uniforms = createUniformBuffer(device, UNIFORM_FLOATS);
  // The MatCap is a picture with a clamped edge: the lookup never leaves the picture, and a
  // clamped edge keeps the rim from wrapping around to the opposite side.
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });

  let bindGroup = null;   // exists once a MatCap has been set
  let depthTexture = null;
  let mesh = null;
  let modelMatrix = mat4();

  // call after the canvas changed size (resizeCanvasToDisplaySize returned true)
  function resize() {
    depthTexture?.destroy();
    depthTexture = createDepthTexture(device, canvas.width, canvas.height);
  }
  resize();

  return {
    resize,

    // The renderer takes ownership of the mesh (from model/gpuMesh.js) and frees the previous one.
    setMesh(gpuMesh) {
      mesh?.destroy();
      mesh = gpuMesh;
      modelMatrix = fitToUnitBox(gpuMesh.bounds);
    },

    // `texture` is a GPUTexture (rgba8unorm, with mipmaps). The renderer only looks at it: whoever
    // made it keeps it and decides when to destroy it. Rebuilding the bind group is cheap.
    setMatCap(texture) {
      bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniforms.buffer } },
          { binding: 1, resource: texture.createView() },
          { binding: 2, resource: sampler },
        ],
      });
    },

    // view: 4x4 view matrix of the camera
    render(view) {
      const projection = perspectiveWebGPU(FOV_DEGREES, canvas.width / canvas.height, NEAR, FAR);
      const modelView = mult(view, modelMatrix);
      uniforms.set(0, flatten(mult(projection, modelView)));
      uniforms.set(16, flatten(modelView));
      // the normals must be in VIEW space for the MatCap lookup, see matcap.wgsl
      uniforms.set(32, flatten(normalMatrix(modelView)));
      uniforms.upload();

      const { pass, submit } = beginFrame(device, context, { clear: BACKGROUND, depthTexture });
      if (mesh && bindGroup) {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.setVertexBuffer(0, mesh.vertexBuffer);
        pass.setIndexBuffer(mesh.indexBuffer, mesh.indexFormat);
        pass.drawIndexed(mesh.indexCount);
      }
      submit();
    },
  };
}
