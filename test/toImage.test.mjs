import test from 'node:test';
import assert from 'node:assert/strict';
import { fileToImage, limitSize, MAX_FILE_BYTES, MAX_IMAGE_SIZE } from '../src/imageSource/toImage.js';
import { fileToObjText } from '../src/imageSource/toObj.js';

// minimal browser stand-ins
const urls = [];
globalThis.URL.createObjectURL = (blob) => { urls.push(blob); return `blob:test/${urls.length}`; };
function bitmapOf(width, height) {
  return { width, height, closed: false, close() { this.closed = true; } };
}
let decode;   // (source, options) => bitmap | throws
globalThis.createImageBitmap = async (source, options) => decode(source, options);

const file = (name, type = '', bytes = [1, 2, 3]) => new File([new Uint8Array(bytes)], name, { type });

test('an image the browser can decode needs no converter and is decoded without colour conversion', async () => {
  let options;
  decode = (_s, o) => { options = o; return bitmapOf(512, 512); };
  const result = await fileToImage(file('a.png', 'image/png'), { convertFile: () => assert.fail('converter used') });
  assert.equal(result.converted, false);
  assert.equal(result.bitmap.width, 512);
  assert.deepEqual(options, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  assert.match(result.previewUrl, /^blob:/);
});

test('a file the browser cannot decode goes through the converter, and its PNG is what is decoded', async () => {
  decode = (source) => {
    if (source instanceof File) throw new Error('cannot decode');
    return bitmapOf(100, 50);
  };
  let asked;
  const result = await fileToImage(file('shape.svg', 'image/svg+xml'), {
    convertFile: async (f, ext) => { asked = [f.name, ext]; return { name: 'shape.png', bytes: new Uint8Array([137, 80, 78, 71]) }; },
  });
  assert.deepEqual(asked, ['shape.svg', 'png']);
  assert.equal(result.converted, true);
  assert.equal(urls.at(-1).type, 'image/png');   // the preview is what convert produced
});

test('a PDF is not even tried in the browser', async () => {
  let decoded = false;
  decode = () => { decoded = true; return bitmapOf(1, 1); };
  decode = (s) => { if (s instanceof File) { decoded = true; } return bitmapOf(10, 10); };
  await fileToImage(file('paper.pdf', 'application/pdf'), { convertFile: async () => ({ name: 'p.png', bytes: new Uint8Array([1]) }) });
  assert.equal(decoded, false);
});

test('converter failures get a readable message, the missing converter keeps its own', async () => {
  decode = () => bitmapOf(1, 1);
  await assert.rejects(
    fileToImage(file('x.docx'), { convertFile: async () => { throw new Error('no path'); } }),
    /Couldn't turn this file into an image\. no path/);
  await assert.rejects(
    fileToImage(file('x.docx'), { convertFile: async () => { throw Object.assign(new Error('not installed'), { name: 'ConverterNotInstalledError' }); } }),
    /not installed/);
});

test('an output that is not a PNG is reported', async () => {
  decode = () => { throw new Error('bad'); };
  await assert.rejects(
    fileToImage(file('x.docx'), { convertFile: async () => ({ name: 'x.png', bytes: new Uint8Array([1]) }) }),
    /not a readable PNG/);
});

test('an abort is passed on unchanged', async () => {
  decode = () => bitmapOf(1, 1);
  const controller = new AbortController();
  const abort = new DOMException('Aborted', 'AbortError');
  await assert.rejects(
    fileToImage(file('x.docx'), { signal: controller.signal, convertFile: async () => { controller.abort(); throw abort; } }),
    e => e === abort);
});

test('empty and oversized files are rejected before anything is decoded', async () => {
  decode = () => assert.fail('decoded');
  await assert.rejects(fileToImage(file('a.png', 'image/png', [])), /empty/);
  const huge = { name: 'a.png', type: 'image/png', size: MAX_FILE_BYTES + 1 };
  await assert.rejects(fileToImage(huge), /too large/);
});

test('limitSize scales to the limit, keeps the aspect ratio, and leaves small images alone', async () => {
  let args;
  decode = (_s, o) => { args = o; return bitmapOf(o.resizeWidth, o.resizeHeight); };
  const big = bitmapOf(4096, 1024);
  const small = await limitSize(big);
  assert.equal(small.width, MAX_IMAGE_SIZE);
  assert.equal(small.height, 512);
  assert.equal(args.resizeQuality, 'high');
  assert.equal(big.closed, true);                 // the full size bitmap is freed
  const fits = bitmapOf(800, 600);
  assert.equal(await limitSize(fits), fits);
});

test('toObj: .obj text goes straight through, other models are converted', async () => {
  const obj = await fileToObjText(file('m.OBJ', '', [118, 32, 49]), { convertFile: () => assert.fail('converter used') });
  assert.equal(obj, 'v 1');

  let asked;
  const text = await fileToObjText(file('m.stl'), {
    convertFile: async (f, ext) => { asked = [f.name, ext]; return { name: 'm.obj', bytes: new TextEncoder().encode('v 0 0 0') }; },
  });
  assert.deepEqual(asked, ['m.stl', 'obj']);
  assert.equal(text, 'v 0 0 0');
  await assert.rejects(fileToObjText(file('m.stl'), { convertFile: async () => { throw new Error('no path'); } }), /Couldn't turn this file into an OBJ model\. no path/);
});
