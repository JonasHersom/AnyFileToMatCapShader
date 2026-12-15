/*! coi-serviceworker v0.1.7 - Guido Zuidhof and contributors, licensed under MIT */
/*! mini-coi - Andrea Giammarchi and contributors, licensed under MIT */
/* The same idea as convert's own public/convert/mini-coi.js, kept here (readable, and at the ROOT
   of the app) so that it covers the whole page, not only the /convert/ folder. */

// Why this exists: ffmpeg (inside the converter) only runs on a "cross-origin isolated" page,
// which a page is only when it is SERVED with these two headers:
//     Cross-Origin-Opener-Policy: same-origin
//     Cross-Origin-Embedder-Policy: require-corp
// `npm run dev` / `npm run preview` send them (vite.config.js). A plain static host (e.g. a
// student web folder) cannot send them, and a page inside an iframe can only be isolated if the
// TOP page is too, so convert's own service worker (which only covers /convert/) is not enough.
// This file does the same job: loaded as a normal <script> it registers itself as a service
// worker, and as a service worker it adds the two headers to the page, to the converter's iframe
// and to every worker script. The first visit reloads once, when the worker takes over.
//
// It needs HTTPS (or localhost) and service workers (not blocked, e.g. by some private modes).
// When the server already sends the headers, nothing is registered.

(({ document: page, navigator: { serviceWorker: container } }) => {
  if (page) {
    //  running as a script in the page: register this file as the service worker 
    if (!container || !('crossOriginIsolated' in self)) return;        // no service workers here
    if (self.crossOriginIsolated && !container.controller) return;     // the server sends the headers
    const script = page.currentScript;
    if (!script) return;
    container.register(script.src, { scope: script.getAttribute('scope') || '.' }).then((registration) => {
      container.addEventListener('controllerchange', () => location.reload());
      if (registration.active && !container.controller) location.reload();   // e.g. after a hard reload
    }, (error) => {
      console.warn('[coi-serviceworker] could not register, ffmpeg conversions will not work:', error);
    });
  } else {
    // running as the service worker 
    addEventListener('install', () => skipWaiting());
    addEventListener('activate', (event) => event.waitUntil(clients.claim()));
    addEventListener('fetch', (event) => {
      const { request } = event;
      if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
      // only documents (the page, the iframe) and worker scripts need the headers
      if (request.mode !== 'navigate' && !request.destination.endsWith('worker')) return;
      event.respondWith(fetch(request).then((response) => {
        const { body, status, statusText } = response;
        if (!status || status > 399) return response;                  // opaque redirects and errors as they are
        const headers = new Headers(response.headers);
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
        headers.set('Cross-Origin-Resource-Policy', 'cross-origin');   // so the iframe may be embedded
        return new Response(status === 204 ? null : body, { status, statusText, headers });
      }));
    });
  }
})(self);
