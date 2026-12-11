import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateSourceFormats, findTargetNode, fileExtension } from '../src/imageSource/formats.js';

const fmt = (format, extension, mime, { from = false, to = false } = {}) => ({ format, extension, mime, from, to, internal: format, name: format, category: 'x' });
const handlerDefs = [
  { name: 'imagemagick', supportedFormats: [fmt('png', 'png', 'image/png', { from: true, to: true }), fmt('tiff', 'tiff', 'image/tiff', { from: true })] },
  { name: 'mupdf', supportedFormats: [fmt('pdf', 'pdf', 'application/pdf', { from: true })] },
  { name: 'threejs', supportedFormats: [
    fmt('stl', 'stl', 'model/stl', { from: true, to: true }),
    fmt('obj', 'obj', 'model/obj', { from: true, to: true }),
    fmt('png', 'png', 'image/png', { to: true }),
  ] },
  { name: 'text', supportedFormats: [fmt('txt', 'txt', 'text/plain', { from: true }), fmt('any', 'ANY', 'ANY', { from: true })] },
  { name: 'xml', supportedFormats: [fmt('xcur', '', 'image/x-x11-cursor', { from: true })] },
];

test('fileExtension', () => {
  assert.equal(fileExtension('Report.Final.PDF'), 'pdf');
  assert.equal(fileExtension('noextension'), '');
  assert.equal(fileExtension('.gitignore'), '');
});

test('a file is matched by its extension', () => {
  const [best] = candidateSourceFormats(handlerDefs, { name: 'paper.PDF', type: '' });
  assert.equal(best.handler.name, 'mupdf');
  assert.equal(best.format.format, 'pdf');
});

test('the extension and MIME type together rank before the extension alone', () => {
  const found = candidateSourceFormats(handlerDefs, { name: 'a.stl', type: 'model/stl' });
  assert.equal(found[0].format.format, 'stl');
});

test('a generic MIME type is not used to guess, and an unknown extension gives nothing', () => {
  assert.deepEqual(candidateSourceFormats(handlerDefs, { name: 'blob.xyz', type: 'application/octet-stream' }), []);
  assert.deepEqual(candidateSourceFormats(handlerDefs, { name: 'blob.xyz', type: 'text/plain' }), []);
});

test('the MIME type finds a file with a wrong extension', () => {
  const found = candidateSourceFormats(handlerDefs, { name: 'scan.dat', type: 'application/pdf' });
  assert.equal(found[0].format.format, 'pdf');
});

test('formats that cannot be read, the ANY format and empty extensions are never candidates', () => {
  const names = candidateSourceFormats(handlerDefs, { name: 'x.png', type: 'image/png' }).map(c => c.handler.name);
  assert.deepEqual(names, ['imagemagick']);   // the threejs png is output-only
  assert.deepEqual(candidateSourceFormats(handlerDefs, { name: 'x.ANY', type: '' }), []);
  assert.deepEqual(candidateSourceFormats(handlerDefs, { name: 'cursor', type: '' }), []);
});

test('the same format of two handlers is one candidate, the first handler wins', () => {
  const twice = [handlerDefs[0], { name: 'other', supportedFormats: [fmt('png', 'png', 'image/png', { from: true })] }];
  const found = candidateSourceFormats(twice, { name: 'a.png', type: 'image/png' });
  assert.equal(found.length, 1);
  assert.equal(found[0].handler.name, 'imagemagick');
});

test('findTargetNode finds the first handler that can write png / obj', () => {
  assert.equal(findTargetNode(handlerDefs, 'png').handler.name, 'imagemagick');
  assert.equal(findTargetNode(handlerDefs, 'obj').handler.name, 'threejs');
  assert.equal(findTargetNode([handlerDefs[1]], 'png'), null);
  assert.throws(() => findTargetNode(handlerDefs, 'gif'));
});


test('.json: the generic json format comes before specialised ones (csljson used to win)', () => {
  const json = [
    { name: 'pandoc', supportedFormats: [fmt('csljson', 'json', 'application/json', { from: true, to: true })] },
    { name: 'config', supportedFormats: [fmt('json', 'json', 'application/json', { from: true, to: true })] },
    { name: 'bson', supportedFormats: [fmt('json', 'json', 'application/json', { from: true, to: true })] },
    { name: 'nbt', supportedFormats: [fmt('mcfunction', 'json', 'application/json', { from: true })] },
  ];
  const found = candidateSourceFormats(json, { name: 'custom-map.json', type: 'application/json' });
  assert.deepEqual(found.map(c => c.format.format), ['json', 'csljson', 'mcfunction']);
  assert.equal(found[0].handler.name, 'config');   // of two handlers for the same format, the first one
});

test('the generic format only breaks ties inside a rank: the extension still beats the MIME type alone', () => {
  const defs = [
    { name: 'a', supportedFormats: [fmt('xml', 'xml', 'application/xml', { from: true })] },
    { name: 'b', supportedFormats: [fmt('svg', 'svg', 'application/xml', { from: true })] },
  ];
  const found = candidateSourceFormats(defs, { name: 'x.svg', type: 'application/xml' });
  assert.equal(found[0].format.format, 'svg');
});
