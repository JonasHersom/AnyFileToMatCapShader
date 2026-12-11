import test from 'node:test';
import assert from 'node:assert/strict';
import { createConvertAdapter, conversionLimits } from '../src/imageSource/convertAdapter.js';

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
  assert.ok(call.options.abort instanceof AbortSignal);   // the adapter's own signal, so it can stop the search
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
  assert.equal(seen.abort.aborted, false);
  const second = new AbortController();
  const win2 = fakeWindow(async (_f, _a, _b, options) => {
    second.abort(new DOMException('stop', 'AbortError'));
    assert.equal(options.abort.aborted, true);      // aborting the caller's signal reaches convert
    options.abort.throwIfAborted();
  });
  const adapter2 = createConvertAdapter({ loadWindow: async () => win2 });
  await assert.rejects(adapter2.convertFile(file('a.pdf'), 'png', { signal: second.signal }), { name: 'AbortError' });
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


// convert logs every failed route with console.error and then simply takes the next route
function endlessSearch({ failEvery = 1, failedLog = '[pandoc] Conversion path failed: x' } = {}) {
  const logged = [];
  const converterConsole = { error: (...args) => logged.push(args.join(' ')) };
  let routes = 0;
  const win = {
    handlerDefs, Uint8Array, console: converterConsole,
    async tryConvertByTraversing(_files, _from, _to, { abort }) {
      for (;;) {                                  // like convert's `for (;;)` over the found paths
        abort.throwIfAborted();
        routes++;
        if (routes % failEvery === 0) converterConsole.error(failedLog);
        await new Promise(r => setTimeout(r, 1));
      }
    },
  };
  return { win, logged, routes: () => routes, converterConsole };
}

test('an endless search is stopped after the 5th failed route, with a message that says what to do', async () => {
  const { win, logged, routes, converterConsole } = endlessSearch();
  const original = converterConsole.error;
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  await assert.rejects(convertFile(file('a.pdf'), 'png'), (error) => {
    assert.equal(error.name, 'ConversionGaveUpError');
    assert.match(error.message, /Something went wrong/);
    assert.match(error.message, /Try a different file/);
    return true;
  });
  assert.equal(conversionLimits.maxPathFailures, 5);
  assert.equal(routes(), 5);
  assert.equal(logged.length, 5);                // the original logging still happens
  assert.equal(converterConsole.error, original); // and the console is put back
});

test('the failures are counted over all the formats that are tried, not per format', async () => {
  const twoFormats = [
    { name: 'a', supportedFormats: [fmt('pdf', 'pdf', 'application/pdf', { from: true }), fmt('pdf2', 'pdf', 'application/x-pdf', { from: true })] },
    handlerDefs[1],
  ];
  const converterConsole = { error() {} };
  let tries = 0;
  const win = { handlerDefs: twoFormats, Uint8Array, console: converterConsole, async tryConvertByTraversing(_f, _from, _to, { abort }) {
    tries++;
    for (let i = 0; i < 3; i++) converterConsole.error('[x] Conversion path failed: y');   // 3 failures, then it gives up by itself
    abort.throwIfAborted();
    return null;
  } };
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  await assert.rejects(convertFile(file('a.pdf'), 'png'), { name: 'ConversionGaveUpError' });
  assert.equal(tries, 2);                          // 3 + 2 failures: the second format was stopped
});

test('other console.error output is not counted', async () => {
  const converterConsole = { error() {} };
  const win = { handlerDefs, Uint8Array, console: converterConsole, async tryConvertByTraversing() {
    for (let i = 0; i < 20; i++) converterConsole.error('[pandoc] Pandoc Error: something');
    return { files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] };
  } };
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  const result = await convertFile(file('a.pdf'), 'png');
  assert.deepEqual([...result.bytes], [1]);
});

test('a search that loops without logging failures is stopped by the time limit', async () => {
  const saved = conversionLimits.timeoutMs;
  conversionLimits.timeoutMs = 30;
  try {
    const { win } = endlessSearch({ failEvery: 1e9 });
    const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
    await assert.rejects(convertFile(file('a.pdf'), 'png'), /took too long\. Try a different file/);
  } finally {
    conversionLimits.timeoutMs = saved;
  }
});

test('the user aborting is still an AbortError, not a "gave up"', async () => {
  const controller = new AbortController();
  const { win } = endlessSearch({ failEvery: 1e9 });
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win });
  const job = convertFile(file('a.pdf'), 'png', { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(job, { name: 'AbortError' });
});
