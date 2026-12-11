// Responsibility: turn a MatCap image (a picture of a lit sphere) into a GPU texture. It knows
// nothing about the renderer; it takes an ImageBitmap or a URL and returns a GPUTexture.
//
// generateMipmap() and numMipLevels() come from genmipmap.js, a classic <script>, which must be
// loaded before the app module. They are used by their bare names: generateMipmap is a top-level
// `const`, which is visible to modules but is NOT a property of globalThis (unlike a function
// declaration), so `globalThis.generateMipmap` would be undefined. Mipmaps keep a small or distant model from
// shimmering, because then many MatCap texels fall on one screen pixel.

// The colour space is left alone everywhere: the bitmap is decoded without conversion and the
// texture is a plain (non-sRGB) rgba8unorm, like the canvas. Do not switch to an -srgb format,
// the MatCap would come out brighter.
export async function decodeImage(blob) {
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

// Uploads a bitmap as an rgba8unorm texture with a full mip chain. Used for the default MatCaps
// and for the source image of the generator (where the mips are the blur).
export function createTextureFromBitmap(device, source) {
  if (typeof generateMipmap !== 'function') {
    throw new Error('genmipmap.js is not loaded. Add <script src="./lib/genmipmap.js"></script> before the app module in index.html.');
  }
  const { width, height } = source;
  const texture = device.createTexture({
    size: [width, height],
    format: 'rgba8unorm',
    mipLevelCount: numMipLevels(width, height),
    // generateMipmap renders into the lower levels, copyExternalImageToTexture needs both
    // COPY_DST and RENDER_ATTACHMENT
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture({ source }, { texture }, [width, height]);
  generateMipmap(device, texture);
  return texture;
}

export const createMatCapTexture = createTextureFromBitmap;

// A MatCap from an image file the app already has (a saved MatCap).
export async function loadMatCapTextureFromBlob(device, blob) {
  let bitmap;
  try {
    bitmap = await decodeImage(blob);
  } catch (error) {
    throw new Error('The saved image is not an image the browser can read.');
  }
  try {
    return createMatCapTexture(device, bitmap);
  } finally {
    bitmap.close();
  }
}

export async function loadMatCapTexture(device, url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download ${url} (${response.status}).`);
  const blob = await response.blob();
  try {
    return await loadMatCapTextureFromBlob(device, blob);
  } catch (error) {
    throw new Error(`${url} is not an image the browser can read.`);
  }
}
