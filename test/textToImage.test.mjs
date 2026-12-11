import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeText, prettyPrint, layoutText, readTextForImage } from '../src/imageSource/textToImage.js';
import { fileToImage } from '../src/imageSource/toImage.js';

const enc = (s) => new TextEncoder().encode(s);

test('looksLikeText: text yes, binary no', () => {
  assert.equal(looksLikeText(enc('{"a": 1}\n\tæøå ✓')), true);
  assert.equal(looksLikeText(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 1])), false);   // NUL
  assert.equal(looksLikeText(new Uint8Array([1, 2, 3, 4])), false);                         // control bytes
  assert.equal(looksLikeText(new Uint8Array([0xff, 0xfe, 0x41, 0x42, 0x43])), false);       // not UTF-8
  assert.equal(looksLikeText(new Uint8Array(0)), false);
});

test('looksLikeText: a sample cut inside a multi-byte character is still text', () => {
  const bytes = enc('abc✓');
  assert.equal(looksLikeText(bytes.subarray(0, bytes.length - 1)), true);
});

test('prettyPrint indents .json files, leaves everything else (and broken JSON) alone', () => {
  assert.equal(prettyPrint('{"a":[1,2]}', 'x.json'), '{\n  "a": [\n    1,\n    2\n  ]\n}');
  assert.equal(prettyPrint('{"a":1}', 'x.txt'), '{"a":1}');
  assert.equal(prettyPrint('{oops', 'x.json'), '{oops');
});

test('layoutText wraps long lines, keeps blank lines and ends an overlong text with an ellipsis', () => {
  assert.deepEqual(layoutText('abcdef\n\nxy', 4, 10), ['abcd', 'ef', '', 'xy']);
  assert.deepEqual(layoutText('a\tb', 10, 10), ['a  b']);
  const long = layoutText(Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n'), 20, 5);
  assert.equal(long.length, 5);
  assert.equal(long[4], '…');
  assert.equal(long[0], 'line 0');
});

test('readTextForImage: text files give text, binary and empty files give null', async () => {
  assert.equal(await readTextForImage(new File(['{"a":1}'], 'x.json')), '{\n  "a": 1\n}');
  assert.equal(await readTextForImage(new File([new Uint8Array([0, 1, 2])], 'x.bin')), null);
  assert.equal(await readTextForImage(new File([], 'x.txt')), null);
});

// ---- fileToImage: the fallback ----
globalThis.URL.createObjectURL ??= () => 'blob:test';
globalThis.createImageBitmap = async () => ({ width: 8, height: 8, close() {} });
const gaveUp = Object.assign(new Error('Something went wrong'), { name: 'ConversionGaveUpError' });

test('a text file the converter gave up on is drawn as text instead of failing', async () => {
  let drawn;
  const result = await fileToImage(new File(['{"a":1}'], 'custom-map.json'), {
    convertFile: async () => { throw gaveUp; },
    renderText: async (text) => { drawn = text; return { bitmap: { width: 8, height: 8, close() {} }, blob: new Blob(['x']) }; },
  });
  assert.equal(result.renderedAsText, true);
  assert.equal(drawn, '{\n  "a": 1\n}');
});

test('a binary file the converter gave up on keeps the converter message', async () => {
  await assert.rejects(
    fileToImage(new File([new Uint8Array([0, 1, 2, 3])], 'x.bin'), { convertFile: async () => { throw gaveUp; } }),
    /Something went wrong/);
});

test('an abort is never turned into a text image', async () => {
  const controller = new AbortController();
  const abort = new DOMException('Aborted', 'AbortError');
  await assert.rejects(
    fileToImage(new File(['hello'], 'a.txt'), {
      signal: controller.signal,
      convertFile: async () => { controller.abort(); throw abort; },
      renderText: async () => assert.fail('drawn'),
    }),
    e => e === abort);
});
