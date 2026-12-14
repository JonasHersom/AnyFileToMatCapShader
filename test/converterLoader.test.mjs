// Tests the iframe loader of convertAdapter.js with a fake document, fetch and iframe.
// One file, one module instance: the loader remembers a successful start, so the order matters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertFile, ConverterNotInstalledError, loaderSettings } from '../src/imageSource/convertAdapter.js';

const fmt = (format, extension, mime, flags) => ({ format, extension, mime, internal: format, name: format, category: 'x', from: false, to: false, ...flags });
const handlerDefs = [
  { name: 'mupdf', supportedFormats: [fmt('pdf', 'pdf', 'application/pdf', { from: true })] },
  { name: 'imagemagick', supportedFormats: [fmt('png', 'png', 'image/png', { to: true })] },
];

function convertWindow() {
  const logs = [];
  return {
    location: { href: 'http://localhost/convert/index.html' },
    document: { readyState: 'complete', getElementById: () => null },   // convert's page has no #canvas
    console: { log: (...a) => logs.push(a), error: () => {} },
    logs,
    Uint8Array,
    handlerDefs,
    traversionGraph: {},
    tryConvertByTraversing: async () => ({ files: [{ name: 'a.png', bytes: new Uint8Array([1, 2]) }] }),
  };
}

let iframe, installed, appended;
function install() {
  appended = 0;
  iframe = { style: {}, contentWindow: { location: { href: 'about:blank' } }, setAttribute() {}, remove() { iframe.removed = true; } };
  globalThis.fetch = async () => ({ ok: installed, json: async () => { if (!installed) throw new SyntaxError('html'); return { hasCache: true }; } });
  globalThis.document = {
    createElement: () => iframe,
    body: { append: () => { appended++; } },
  };
}
const pdf = () => new File([new Uint8Array([1, 2, 3])], 'a.pdf');

test('a converter that is not built gives ConverterNotInstalledError and no iframe', async () => {
  installed = false; install();
  await assert.rejects(convertFile(pdf(), 'png'), (e) => e instanceof ConverterNotInstalledError && /build:convert/.test(e.message));
  assert.equal(appended, 0);
});

test('the iframe is started, survives a reload, and is ready when convert logs its message', async () => {
  installed = true; install();
  const first = convertWindow();
  iframe.contentWindow = first;                       // first load ...
  const result = convertFile(pdf(), 'png');
  await new Promise(r => setTimeout(r, 250));         // the loader hooked console.log of `first`
  const second = convertWindow();                     // ... and convert's service worker reloads the iframe
  iframe.contentWindow = second;
  await new Promise(r => setTimeout(r, 250));
  second.console.log('Built initial format list.');   // only the second window announces itself
  const output = await result;
  assert.deepEqual([...output.bytes], [1, 2]);
  assert.equal(appended, 1);
  const style = iframe.style.cssText ?? iframe.style;
  assert.match(style, /opacity:0/);                      // not seen, but in view and not "hidden":
  assert.doesNotMatch(style, /visibility:hidden|left:-/); // browsers throttle those (see CONVERTER_FRAME_STYLE)
  assert.equal(iframe.src, 'convert/index.html');   // the file, not the folder: see convertAdapter.js
});

test('the loaded converter is reused, no second iframe', async () => {
  const output = await convertFile(pdf(), 'png');
  assert.deepEqual([...output.bytes], [1, 2]);
  assert.equal(appended, 1);
});

test('an iframe that shows this app\'s own page (the dev server\'s fallback) fails fast with a clear message', async () => {
  // a new module instance, because the loader remembers the converter that started in the tests above
  const { convertFile: fresh } = await import('../src/imageSource/convertAdapter.js?own-app');
  installed = true; install();
  const own = convertWindow();
  own.document = { readyState: 'complete', getElementById: (id) => (id === 'canvas' ? {} : null) };
  iframe.contentWindow = own;
  await assert.rejects(fresh(pdf(), 'png'), /did not serve convert\/index\.html.*own page.*build:convert/s);
  assert.equal(iframe.removed, true);
});

test('a converter that never gets ready: the error says what it waited for and what it reported', async () => {
  const mod = await import('../src/imageSource/convertAdapter.js?timeout');
  mod.loaderSettings.startTimeoutMs = 500;
  installed = true; install();
  const stuck = convertWindow();
  stuck.handlerDefs = [];                 // no cache.json: the list of formats never arrives
  stuck.traversionGraph = undefined;
  iframe.contentWindow = stuck;
  const statuses = [];
  const result = mod.convertFile(pdf(), 'png', { onStatus: s => statuses.push(s) });
  await new Promise(r => setTimeout(r, 250));
  stuck.console.error(new Error('Could not load formats.'));   // what convert's own code logs
  await assert.rejects(result, /did not start in time \(waiting for the list of formats, the search graph\).*Errors inside it: Could not load formats\./s);
  assert.ok(statuses.some(s => /Starting the converter… \d+ s \(waiting for the list of formats/.test(s)), statuses.join('|'));
  assert.equal(iframe.removed, true);
});
