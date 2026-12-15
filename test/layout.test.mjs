import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Vite's production build puts the stylesheet link of src/style.css AFTER the inline <style> of
// index.html (dev keeps the order). A rule in both with the same specificity is therefore won by
// style.css in the built site only: `main` kept max-width: 1200px and padding, and the canvas
// kept its border, which made it 1158 px wide. The app's rules must be MORE specific.

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const rules = (css) => [...strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  selectors: selector.split(',').map(s => s.trim()).filter(s => s && !s.startsWith('@')),
  properties: [...body.matchAll(/([a-z-]+)\s*:/g)].map(m => m[1]),
}));

// (ids, classes+attributes+pseudo-classes, elements), enough for the selectors used here
function specificity(selector) {
  const s = selector.replace(/\[[^\]]*\]/g, '.x').replace(/::?[a-z-]+(\([^)]*\))?/g, '.p');
  return [(s.match(/#[\w-]+/g) ?? []).length, (s.match(/\.[\w-]+/g) ?? []).length,
    (s.replace(/[#.][\w-]+/g, ' ').match(/(^|[\s>+~])[a-z][a-z0-9]*/gi) ?? []).length];
}
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const styleCss = rules(fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8'));
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const inline = rules(html.match(/<style>([\s\S]*?)<\/style>/)[1]);

test('specificity helper', () => {
  assert.deepEqual(specificity('main'), [0, 0, 1]);
  assert.deepEqual(specificity('body > main'), [0, 0, 2]);
  assert.deepEqual(specificity('body canvas'), [0, 0, 2]);
  assert.deepEqual(specificity('#matcap-preview'), [1, 0, 0]);
  assert.deepEqual(specificity('.tab-button.is-selected'), [0, 2, 0]);
  assert.deepEqual(specificity('.controls label'), [0, 1, 1]);
});

test('no inline rule that sets the same property as a src/style.css rule on the same element ties with it', () => {
  const clashes = [];
  for (const mine of inline) {
    for (const theirs of styleCss) {
      const shared = mine.properties.filter(p => theirs.properties.includes(p));
      if (shared.length === 0) continue;
      for (const a of mine.selectors) {
        for (const b of theirs.selectors) {
          // the same selector, or the same last element: the same elements are matched
          const sameTarget = a === b || a.split(/[\s>]+/).pop() === b.split(/[\s>]+/).pop();
          if (sameTarget && compare(specificity(a), specificity(b)) <= 0) clashes.push(`${a} (inline) vs ${b} (style.css): ${shared.join(', ')}`);
        }
      }
    }
  }
  assert.deepEqual(clashes, []);
});

test('the main canvas and main element overrides are in the page and beat style.css', () => {
  const find = (selector) => inline.find(r => r.selectors.includes(selector));
  const main = find('body > main'), canvas = find('body canvas');
  assert.ok(main && canvas);
  for (const property of ['max-width', 'padding']) assert.ok(main.properties.includes(property), property);
  for (const property of ['border', 'width', 'height']) assert.ok(canvas.properties.includes(property), property);
});

test('the service worker script comes before everything else in <head>', () => {
  const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
  const first = head.indexOf('<script');
  assert.ok(first > 0);
  assert.match(head.slice(first), /^<script src="\.\/coi-serviceworker\.js"><\/script>/);
  assert.ok(head.indexOf('coi-serviceworker.js') < head.indexOf('stylesheet'));
});
