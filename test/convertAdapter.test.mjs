import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createConvertAdapter, conversionLimits, useTimerAnimationFrames, measureAnimationFrames, CONVERTER_FRAME_STYLE, isolationHint,
} from '../src/imageSource/convertAdapter.js';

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


//  animation frames: the converter's iframe is not shown, so the browser throttles its frames 

// a window whose animation frames arrive every `frameMs` (60 fps ~ 16, a throttled iframe ~ 1000, 0 = never)
function windowWithFrames(frameMs, extra = {}) {
  const win = {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    performance: { now: () => performance.now() },
    requestAnimationFrame: (callback) => { if (frameMs > 0) setTimeout(() => callback(performance.now()), frameMs); return 1; },
    cancelAnimationFrame() {},
    ...extra,
  };
  return win;
}

test('useTimerAnimationFrames: frames come from a timer, with a timestamp, and can be cancelled', async () => {
  const win = windowWithFrames(5000);          // the native frames would take 5 s
  assert.equal(useTimerAnimationFrames(win), true);
  const timestamp = await new Promise(resolve => win.requestAnimationFrame(resolve));
  assert.equal(typeof timestamp, 'number');
  let called = false;
  const id = win.requestAnimationFrame(() => { called = true; });
  win.cancelAnimationFrame(id);
  win.cancelAnimationFrame(99999);             // an unknown id is fine
  await new Promise(r => setTimeout(r, 60));
  assert.equal(called, false);
  const first = win.requestAnimationFrame(() => {}), second = win.requestAnimationFrame(() => {});
  assert.notEqual(first, second);
});

test('useTimerAnimationFrames: only once per window, and not for a window without timers', () => {
  const win = windowWithFrames(16);
  assert.equal(useTimerAnimationFrames(win), true);
  const replaced = win.requestAnimationFrame;
  assert.equal(useTimerAnimationFrames(win), false);
  assert.equal(win.requestAnimationFrame, replaced);
  assert.equal(useTimerAnimationFrames({}), false);
});

test('a conversion that waits for 2 frames per step is not slowed down by a throttled iframe', async () => {
  const twoFrames = (win) => new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
  const throttled = () => windowWithFrames(150, {   // "150 ms a frame", 1000 in a real throttled iframe
    handlerDefs, Uint8Array,
    async tryConvertByTraversing() {
      for (let step = 0; step < 3; step++) await twoFrames(this);   // pandoc -> html -> svg -> png
      return { files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] };
    },
  });

  const slow = throttled();                                     // what the iframe used to do
  let started = Date.now();
  await slow.tryConvertByTraversing();
  const before = Date.now() - started;
  assert.ok(before >= 800, `expected the throttled frames to cost ~900 ms, it took ${before} ms`);

  const win = throttled();                                      // the same window, through the adapter
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win, log() {} });
  started = Date.now();
  await convertFile(file('a.pdf'), 'png');
  const after = Date.now() - started;
  assert.ok(after < before / 4, `expected the adapter to be much faster than ${before} ms, it took ${after} ms`);
});

test('measureAnimationFrames reports the real frame rate, and 0 when no frame ever comes', async () => {
  const fast = await new Promise(resolve => measureAnimationFrames(windowWithFrames(10), resolve, 150, 50));
  assert.ok(fast > 30 && fast < 150, `${fast}`);
  const throttled = await new Promise(resolve => measureAnimationFrames(windowWithFrames(1000), resolve, 150, 50));
  assert.ok(throttled <= 7, `${throttled}`);
  const never = await new Promise(resolve => measureAnimationFrames(windowWithFrames(0), resolve, 50, 20));
  assert.equal(never, 0);
  measureAnimationFrames({}, () => assert.fail('no window to measure'));   // not a window: nothing happens
});

test('the frame the converter lives in is in view and not "hidden", which browsers throttle', () => {
  assert.doesNotMatch(CONVERTER_FRAME_STYLE, /visibility\s*:\s*hidden/);
  assert.doesNotMatch(CONVERTER_FRAME_STYLE, /display\s*:\s*none/);
  assert.doesNotMatch(CONVERTER_FRAME_STYLE, /(left|top)\s*:\s*-/);          // not off screen
  assert.match(CONVERTER_FRAME_STYLE, /opacity\s*:\s*0/);                     // but not seen
  assert.match(CONVERTER_FRAME_STYLE, /pointer-events\s*:\s*none/);
  assert.match(CONVERTER_FRAME_STYLE, /width\s*:\s*[1-9]\d*px/);              // laid out: a real size
  assert.match(CONVERTER_FRAME_STYLE, /height\s*:\s*[1-9]\d*px/);
});

test('every conversion logs how long it took and how many routes failed', async () => {
  const lines = [];
  const win = fakeWindow(async () => ({ files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] }));
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win, log: (line) => lines.push(line) });
  await convertFile(file('a.pdf'), 'png');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /a\.pdf -> \.png in \d+\.\d s \(0 failed routes, from /);
});

//  slow conversions: the status line shows the time and says why it can take long 

test('while convert works the status line shows the elapsed time, then explains that some conversions are slow', async () => {
  const saved = { ...conversionLimits };
  Object.assign(conversionLimits, { statusEveryMs: 20, slowHintAfterMs: 120 });
  try {
    const lines = [];
    const win = fakeWindow(async () => {
      await new Promise(r => setTimeout(r, 300));          // a slow conversion
      return { files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] };
    });
    const { convertFile } = createConvertAdapter({ loadWindow: async () => win, log() {} });
    await convertFile(file('song.pdf'), 'png', { onStatus: (line) => lines.push(line) });

    assert.equal(lines.filter(l => l.startsWith('Converting song.pdf…')).length > 3, true, 'refreshed while it works');
    const first = lines.find(l => l.startsWith('Converting')), last = lines.at(-1);
    assert.doesNotMatch(first, / \d+ s/);          // no counter and no hint in the first line
    assert.doesNotMatch(first, /slow/);
    assert.ok(lines.some(l => /… \d+ s/.test(l) && !/slow/.test(l)), 'a counter comes before the hint');
    assert.match(last, /Some conversions are slow with the converter library/);
    assert.match(last, /audio and large files/);

    const count = lines.length;
    await new Promise(r => setTimeout(r, 120));
    assert.equal(lines.length, count, 'the ticker stops when the conversion is over');
  } finally {
    Object.assign(conversionLimits, saved);
  }
});

test('the status line counts seconds, and the attempt number when routes failed', async () => {
  const saved = { ...conversionLimits };
  Object.assign(conversionLimits, { statusEveryMs: 10, slowHintAfterMs: 1e9 });
  try {
    const lines = [];
    const converterConsole = { error() {} };
    const win = { handlerDefs, Uint8Array, console: converterConsole, async tryConvertByTraversing() {
      converterConsole.error('[x] Conversion path failed: y');
      await new Promise(r => setTimeout(r, 80));
      return { files: [{ name: 'a.png', bytes: new Uint8Array([1]) }] };
    } };
    const { convertFile } = createConvertAdapter({ loadWindow: async () => win, log() {} });
    await convertFile(file('a.pdf'), 'png', { onStatus: (line) => lines.push(line) });
    assert.ok(lines.some(l => /\(attempt 2 of 5\)/.test(l)));
    assert.ok(lines.every(l => !/slow/.test(l)));
  } finally {
    Object.assign(conversionLimits, saved);
  }
});

test('the safety timeout is far longer than a slow conversion (audio: about 20 s per minute of sound)', () => {
  assert.ok(conversionLimits.timeoutMs >= 5 * 60_000);
});


//  ffmpeg needs a cross-origin isolated page 

test('isolationHint only speaks up when the converter window is known not to be isolated', () => {
  assert.match(isolationHint({ crossOriginIsolated: false }), /not cross-origin isolated, which ffmpeg needs/);
  assert.match(isolationHint({ crossOriginIsolated: false }), /coi-serviceworker\.js/);
  assert.equal(isolationHint({ crossOriginIsolated: true }), '');
  assert.equal(isolationHint({}), '');                 // an old browser without the property: no guess
  assert.equal(isolationHint(undefined), '');
});

test('after 5 failed routes on a page that is not isolated the message says why, on an isolated page it does not', async () => {
  for (const [isolated, expected] of [[false, true], [true, false]]) {
    const { win } = endlessSearch();
    win.crossOriginIsolated = isolated;
    const { convertFile } = createConvertAdapter({ loadWindow: async () => win, log() {} });
    await assert.rejects(convertFile(file('a.pdf'), 'png'), (error) => {
      assert.equal(error.name, 'ConversionGaveUpError');
      assert.match(error.message, /Try a different file/);
      assert.equal(/cross-origin isolated/.test(error.message), expected);
      return true;
    });
  }
});

test('a plain converter error also gets the hint on a page that is not isolated', async () => {
  const win = fakeWindow(async () => { throw new Error("can't run without multithreading!"); });
  win.crossOriginIsolated = false;
  const { convertFile } = createConvertAdapter({ loadWindow: async () => win, log() {} });
  await assert.rejects(convertFile(file('a.pdf'), 'png'), /multithreading!.*not cross-origin isolated/);
});
