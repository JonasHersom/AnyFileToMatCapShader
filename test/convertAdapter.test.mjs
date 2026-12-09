import test from 'node:test';
import assert from 'node:assert/strict';
import { createConvertAdapter } from '../src/imageSource/convertAdapter.js';

const fmt = (format, extension, mime, flags) => ({ format, extension, mime, internal: format, name: format, category: 'x', from: false, to: false, ...flags });
const handlerDefs = [
  { name: 'mupdf', supportedFormats: [fmt('pdf', 'pdf', 'application/pdf', { from: true })] },
  { name: 'imagemagick', supportedFormats: [fmt('png', 'png', 'image/png', { to: true, from: true })] },
];

// a stand-in for the converter's window
function fakeWindow(tryConvert) {
  return { handlerDefs, Uint8Array, tryConvertByTraversing: tryConvert };
}
const file = (name, bytes = [1, 2, 3, 4], type = '') => new File([new Uint8Array(bytes)], name, { type });

test('converts a file: finds the formats, passes the bytes and returns a copy of the output', async () => {
  let call;
  const win = fakeWindow(async (files, from, to, options) => {
    call = { files, from, to, options };
    return { files: [{ name: 'doc.png', bytes: new Uint8Array([9, 8, 7]) }], path: [] };
  });
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  const statuses = [];
  const result = await convertFile(file('doc.pdf'), 'png', { onStatus: s => statuses.push(s) });

  assert.equal(result.name, 'doc.png');
  assert.deepEqual([...result.bytes], [9, 8, 7]);
  assert.equal(call.from.format.format, 'pdf');
  assert.equal(call.from.handler.name, 'mupdf');
  assert.equal(call.to.format.format, 'png');
  assert.equal(call.files.length, 1);
  assert.equal(call.files[0].name, 'doc.pdf');
  assert.deepEqual([...call.files[0].bytes], [1, 2, 3, 4]);
  assert.equal(call.options, undefined);   // no signal, no options
  assert.deepEqual(statuses, ['Loading the converter…', 'Converting doc.pdf…']);
});

test('the abort signal is passed on to convert', async () => {
  const controller = new AbortController();
  let seen;
  const win = fakeWindow(async (_f, _a, _b, options) => {
    seen = options;
    return { files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] };
  });
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  await convertFile(file('a.pdf'), 'png', { signal: controller.signal });
  assert.equal(seen.abort, controller.signal);
});

test('every try gets its own copy of the bytes (convert empties the buffer it is given)', async () => {
  const handlers = [
    { name: 'a', supportedFormats: [fmt('pdf', 'pdf', 'application/pdf', { from: true }), fmt('pdf2', 'pdf', 'application/x-pdf', { from: true })] },
    handlerDefs[1],
  ];
  const buffers = [];
  const win = { handlerDefs: handlers, Uint8Array, tryConvertByTraversing: async (files) => {
    buffers.push(files[0].bytes);
    files[0].bytes.fill(0);                                  // what a transfer does to the data
    return buffers.length < 2 ? null : { files: [{ name: 'a.png', bytes: new Uint8Array([5]) }] };
  } };
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  const result = await convertFile(file('a.pdf', [7, 7, 7]), 'png');
  assert.equal(buffers.length, 2);                           // the second format was tried after the first found no path
  assert.deepEqual([...result.bytes], [5]);
  assert.notEqual(buffers[0].buffer, buffers[1].buffer);
});

test('no path (null) and failures become an error with the converter\'s message', async () => {
  let win = fakeWindow(async () => null);
  let adapter = createConvertAdapter({ loadWindow: async () => win });
  await assert.rejects(adapter.convertFile(file('a.pdf'), 'png'), /found no way to turn a\.pdf into \.png/);

  win = fakeWindow(async () => { throw new Error('Could not find a path.'); });
  adapter = createConvertAdapter({ loadWindow: async () => win });
  await assert.rejects(adapter.convertFile(file('a.pdf'), 'png'), /Could not find a path\./);

  win = fakeWindow(async () => ({ files: [{ name: 'a.png', bytes: new Uint8Array(0) }] }));
  adapter = createConvertAdapter({ loadWindow: async () => win });
  await assert.rejects(adapter.convertFile(file('a.pdf'), 'png'), /found no way/);   // empty output is no output
});

test('unknown extension, missing extension and unsupported target', async () => {
  const win = fakeWindow(async () => null);
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  await assert.rejects(convertFile(file('a.zzz'), 'png'), /does not know the \.zzz format/);
  await assert.rejects(convertFile(file('noext'), 'png'), /no extension/);
  await assert.rejects(convertFile(file('a.pdf'), 'obj'), /cannot make \.obj/);
});

test('conversions never overlap (convert keeps its search state in module variables)', async () => {
  let running = 0, maxRunning = 0;
  const win = fakeWindow(async () => {
    running++; maxRunning = Math.max(maxRunning, running);
    await new Promise(r => setTimeout(r, 15));
    running--;
    return { files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] };
  });
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  await Promise.all([convertFile(file('1.pdf'), 'png'), convertFile(file('2.pdf'), 'png'), convertFile(file('3.pdf'), 'png')]);
  assert.equal(maxRunning, 1);
});

test('a failed job does not block the next one', async () => {
  let n = 0;
  const win = fakeWindow(async () => (++n === 1 ? null : { files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] }));
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  const first = convertFile(file('1.pdf'), 'png').catch(e => e);
  const second = convertFile(file('2.pdf'), 'png');
  assert.ok((await first) instanceof Error);
  assert.deepEqual([...(await second).bytes], [1]);
});

test('an aborted job stops and says so (AbortError), also before it starts', async () => {
  const controller = new AbortController();
  const win = fakeWindow(async (_f, _a, _b, { abort }) => {
    controller.abort();
    abort.throwIfAborted();
  });
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  await assert.rejects(convertFile(file('a.pdf'), 'png', { signal: controller.signal }), { name: 'AbortError' });

  const already = new AbortController(); already.abort();
  await assert.rejects(convertFile(file('a.pdf'), 'png', { signal: already.signal }), { name: 'AbortError' });
});
