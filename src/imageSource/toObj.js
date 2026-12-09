// Responsibility: any 3D file -> OBJ text.
//   .obj goes straight through. Everything else (STL, PLY, GLB, ...) is turned into OBJ by convert,
//   which is imported lazily, so the converter and its WASM only load when they are needed.

import { checkFileSize } from './toImage.js';

/**
 * @param {File} file
 * @param {{ signal?: AbortSignal, onStatus?: (text: string) => void, convertFile?: Function }} options
 *   `convertFile` is only passed in tests.
 * @returns {Promise<string>}
 */
export async function fileToObjText(file, { signal, onStatus, convertFile } = {}) {
  checkFileSize(file);
  if (file.name.toLowerCase().endsWith('.obj')) return file.text();

  convertFile ??= (await import('./convertAdapter.js')).convertFile;
  let output;
  try {
    output = await convertFile(file, 'obj', { signal, onStatus });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error.name === 'ConverterNotInstalledError') throw error;
    throw new Error(`Couldn't turn this file into an OBJ model. ${error.message}`);
  }
  return new TextDecoder().decode(output.bytes);
}
