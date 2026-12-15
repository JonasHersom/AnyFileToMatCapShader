import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/coi-serviceworker.js', import.meta.url), 'utf8');

// as a script in the page 
function runInPage({ isolated, controller = null, serviceWorker = true, registerResult } = {}) {
  const log = { registered: [], reloads: 0, listeners: {}, warnings: [] };
  const container = {
    controller,
    register: (src, options) => { log.registered.push([src, options]); return registerResult ?? Promise.resolve({ active: null }); },
    addEventListener: (type, fn) => { log.listeners[type] = fn; },
  };
  const self = {
    crossOriginIsolated: isolated,
    document: { currentScript: { src: 'https://host/~me/Project/coi-serviceworker.js', getAttribute: () => null } },
    navigator: serviceWorker ? { serviceWorker: container } : {},
    location: { reload: () => { log.reloads++; } },
    console: { warn: (...a) => log.warnings.push(a) },
  };
  if (isolated === undefined) delete self.crossOriginIsolated;
  self.self = self;
  vm.runInNewContext(source, self);
  return { log, self };
}

test('page: when the page is not isolated it registers itself, with the scope of its own folder', async () => {
  const { log } = runInPage({ isolated: false });
  // (through JSON: the objects were made inside the vm sandbox)
  assert.equal(JSON.stringify(log.registered), JSON.stringify([['https://host/~me/Project/coi-serviceworker.js', { scope: '.' }]]));
  await new Promise(r => setImmediate(r));
  assert.equal(typeof log.listeners.controllerchange, 'function');
  log.listeners.controllerchange();                  // the worker took over: reload once
  assert.equal(log.reloads, 1);
});

test('page: an already active worker that does not control this page (hard reload) reloads at once', async () => {
  const { log } = runInPage({ isolated: false, registerResult: Promise.resolve({ active: {} }) });
  await new Promise(r => setImmediate(r));
  assert.equal(log.reloads, 1);
});

test('page: when the server sends the headers nothing is registered', () => {
  const { log } = runInPage({ isolated: true });
  assert.deepEqual(log.registered, []);
});

test('page: isolated by the worker itself (it controls the page): registers again to stay up to date, no reload', async () => {
  const { log } = runInPage({ isolated: true, controller: {} });
  assert.equal(log.registered.length, 1);
  await new Promise(r => setImmediate(r));
  assert.equal(log.reloads, 0);
});

test('page: without service workers (insecure page, blocked) or without the isolation api it does nothing and does not throw', () => {
  assert.deepEqual(runInPage({ isolated: false, serviceWorker: false }).log.registered, []);
  assert.deepEqual(runInPage({ isolated: undefined }).log.registered, []);
});

test('page: a registration that fails is reported in the console, not thrown', async () => {
  const { log } = runInPage({ isolated: false, registerResult: Promise.reject(new Error('blocked')) });
  await new Promise(r => setImmediate(r));
  assert.equal(log.warnings.length, 1);
  assert.match(String(log.warnings[0][0]), /could not register/);
});

//  as the service worker 
function runAsWorker() {
  const handlers = {};
  const calls = { skipWaiting: 0, claim: 0 };
  const self = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: () => { calls.skipWaiting++; },
    clients: { claim: () => { calls.claim++; return Promise.resolve(); } },
    navigator: {},
    Headers, Response,
    fetch: async (request) => request.__response,
  };
  self.self = self;
  vm.runInNewContext(source, { ...self, skipWaiting: self.skipWaiting, clients: self.clients, addEventListener: self.addEventListener, self });
  return { handlers, calls };
}

async function handle(handlers, request, response) {
  let answered;
  const event = { request: { cache: 'default', mode: 'no-cors', destination: '', ...request, __response: response }, respondWith: (p) => { answered = p; } };
  // the worker calls fetch(request): give it the prepared response
  event.request.__response = response;
  handlers.fetch(event);
  return answered ? await answered : undefined;
}

test('worker: takes control at once (install + activate)', () => {
  const { handlers, calls } = runAsWorker();
  handlers.install();
  assert.equal(calls.skipWaiting, 1);
  let waited;
  handlers.activate({ waitUntil: (p) => { waited = p; } });
  assert.ok(waited);
  assert.equal(calls.claim, 1);
});

test('worker: the page, the iframe and worker scripts get the isolation headers, the rest is left alone', async () => {
  const { handlers } = runAsWorker();
  const original = () => new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } });

  for (const request of [{ mode: 'navigate', destination: 'document' }, { mode: 'navigate', destination: 'iframe' },
                         { destination: 'worker' }, { destination: 'sharedworker' }]) {
    const response = await handle(handlers, request, original());
    assert.equal(response.headers.get('Cross-Origin-Opener-Policy'), 'same-origin', JSON.stringify(request));
    assert.equal(response.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
    assert.equal(response.headers.get('Cross-Origin-Resource-Policy'), 'cross-origin');
    assert.equal(response.headers.get('Content-Type'), 'text/html', 'the other headers stay');
    assert.equal(await response.text(), '<html>', 'the body stays');
  }
  for (const request of [{ destination: 'script' }, { destination: 'image' }, { destination: '' }, { destination: 'style' }]) {
    assert.equal(await handle(handlers, request, original()), undefined, `${request.destination} is not answered by the worker`);
  }
});

test('worker: errors, opaque redirects and 204 are passed on correctly, and only-if-cached cross-origin is skipped', async () => {
  const { handlers } = runAsWorker();
  const missing = new Response('nope', { status: 404 });
  assert.equal(await handle(handlers, { mode: 'navigate' }, missing), missing);        // no headers added to an error
  const opaque = { status: 0, headers: new Headers() };
  assert.equal(await handle(handlers, { mode: 'navigate' }, opaque), opaque);          // e.g. /Project -> /Project/
  const empty = await handle(handlers, { mode: 'navigate' }, new Response(null, { status: 204 }));
  assert.equal(empty.status, 204);
  assert.equal(empty.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  assert.equal(await handle(handlers, { mode: 'navigate', cache: 'only-if-cached' }, new Response('x')), undefined);
  const sameOrigin = await handle(handlers, { mode: 'same-origin', cache: 'only-if-cached', destination: 'worker' }, new Response('x'));
  assert.ok(sameOrigin);
});
