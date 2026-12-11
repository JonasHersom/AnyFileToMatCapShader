// Responsibility: any file -> an ImageBitmap (and a URL for the preview <img>).
//   1. the browser can decode it (png, jpg, webp, gif, bmp, avif, ...): no converter needed.
//   2. otherwise convert turns it into a PNG. The converter (and its WASM) is imported lazily,
//      so a page that only ever sees images never loads it.

import { readTextForImage, renderTextImage } from './textToImage.js';

export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_IMAGE_SIZE = 2048;   // px on the long side, larger images are scaled down

const BROWSER_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'bmp', 'avif', 'ico']);

// Same options as createImageTexture in the course helpers: no colour management, no premultiplying.
const DECODE_OPTIONS = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };

const extensionOf = (name) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

export function checkFileSize(file) {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`The file is too large (${(file.size / 1048576).toFixed(0)} MB, the limit is ${MAX_FILE_BYTES / 1048576} MB).`);
  }
  if (file.size === 0) throw new Error('The file is empty.');
}

// Scales the bitmap down so that its long side is at most `max`. Returns the same bitmap if it fits.
export async function limitSize(bitmap, max = MAX_IMAGE_SIZE) {
  const longSide = Math.max(bitmap.width, bitmap.height);
  if (longSide <= max) return bitmap;
  const scale = max / longSide;
  const resized = await createImageBitmap(bitmap, {
    resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
    resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
    resizeQuality: 'high',
  });
  bitmap.close();
  return resized;
}

async function tryBrowserDecode(file) {
  const looksLikeImage = file.type.startsWith('image/') || BROWSER_IMAGE_EXTENSIONS.has(extensionOf(file.name));
  if (!looksLikeImage) return null;
  try {
    return await createImageBitmap(file, DECODE_OPTIONS);
  } catch {
    return null;   // e.g. SVG or TIFF: the converter may know it
  }
}

/**
 * @param {File} file
 * @param {{ signal?: AbortSignal, onStatus?: (text: string) => void, convertFile?: Function,
 *           readText?: Function, renderText?: Function }} options
 *   `convertFile`, `readText` and `renderText` are only passed in tests.
 * @returns {Promise<{ bitmap: ImageBitmap, previewUrl: string, converted: boolean, renderedAsText?: boolean }>}
 *   The caller closes the bitmap and revokes previewUrl (URL.revokeObjectURL) when done.
 *   A plain-text file that convert could not handle (or gave up on) is drawn as text instead.
 */
export async function fileToImage(file, { signal, onStatus, convertFile, readText = readTextForImage, renderText = renderTextImage } = {}) {
  checkFileSize(file);

  const direct = await tryBrowserDecode(file);
  if (direct) {
    return { bitmap: await limitSize(direct), previewUrl: URL.createObjectURL(file), converted: false };
  }

  convertFile ??= (await import('./convertAdapter.js')).convertFile;
  let output;
  try {
    output = await convertFile(file, 'png', { signal, onStatus });
  } catch (error) {
    if (signal?.aborted) throw error;
    const text = await readText(file);
    if (text !== null) {
      onStatus?.(`Drawing the text of ${file.name}…`);
      const page = await renderText(text);
      return { bitmap: await limitSize(page.bitmap), previewUrl: URL.createObjectURL(page.blob), converted: true, renderedAsText: true };
    }
    // these two already say what to do next
    if (error.name === 'ConverterNotInstalledError' || error.name === 'ConversionGaveUpError') throw error;
    throw new Error(`Couldn't turn this file into an image. ${error.message}`);
  }

  const png = new Blob([output.bytes], { type: 'image/png' });
  let bitmap;
  try {
    bitmap = await createImageBitmap(png, DECODE_OPTIONS);
  } catch {
    throw new Error("Couldn't turn this file into an image. The converter's result is not a readable PNG.");
  }
  return { bitmap: await limitSize(bitmap), previewUrl: URL.createObjectURL(png), converted: true };
}
