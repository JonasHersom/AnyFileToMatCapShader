// Responsibility: the ONLY place that talks to p2r3/convert.
//
//   convertFile(file, 'png' | 'obj') -> { name, bytes }   (convert's FileData)
//
// Convert is an app, not a library (architecture.md §7, option C): it has no convert(file, ext)
// function, its handlers need its own build (bun, WASM, workers), and its path search lives next
// to its UI code. So we do not import anything from src/convert/. scripts/build-convert.mjs builds
// the app and puts it in public/convert/, and this file loads it into a hidden iframe on the SAME
// origin and calls the function convert already puts on its window for exactly this purpose:
// window.tryConvertByTraversing(files, from, to). No postMessage, and convert is never edited.
//
// The converter is loaded lazily, at the first file that the browser cannot decode itself.

import { candidateSourceFormats, findTargetNode, fileExtension } from './formats.js';

const CONVERTER_URL = 'convert/index.html';             // relative: the site also works from a sub-folder
const READY_URL = 'convert/ready.json';                 // written by scripts/build-convert.mjs
const READY_MESSAGE = 'Built initial format list.';     // what convert logs when its format graph is ready
const POLL_MS = 100;
const STABLE_MS = 3000;                                 // fallback when the ready message was missed

export const loaderSettings = {
  startTimeoutMs: 120_000,
};

// Convert's path search has no limit of its own: when a route fails it just takes the next one,
// forever (its loop is `for (;;) { next path; try it; on failure continue }`). We cannot edit
// convert, so the adapter counts the failures convert logs and stops the search itself.
export const conversionLimits = {
  maxPathFailures: 5,       // failed routes (over all the formats we try) before we give up
  timeoutMs: 600_000,       // safety net for searches that loop without logging a failure. Long
                            // because slow conversions are real: audio takes about 20 s per minute of
                            // sound (see "Slow conversions" in architecture.md)
  statusEveryMs: 1000,      // the status line is refreshed with the elapsed time this often ...
  slowHintAfterMs: 8000,    // ... and after this long it says that some conversions are just slow
};
const PATH_FAILED_MESSAGE = 'Conversion path failed';   // logged by convert with console.error

export class ConversionGaveUpError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConversionGaveUpError';
  }
}

export class ConverterNotInstalledError extends Error {
  constructor() {
    super('The file converter is not installed. Run "bun run build:convert" once (see README). '
      + 'Images (PNG, JPG, WebP, GIF, BMP, AVIF) and .obj models work without it.');
    this.name = 'ConverterNotInstalledError';
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
}

function formatConsoleError(args) {
  return args
    .map((arg) => (arg instanceof Error ? arg.message : String(arg)))
    .join(' ');
}

// Calls `onFailure()` every time convert logs a failed route, until the returned function is
// called. Wraps console.error of the converter's window, and puts the old one back afterwards.
function watchPathFailures(win, onFailure) {
  const converterConsole = win.console;
  if (!converterConsole || typeof converterConsole.error !== 'function') return () => {};
  const original = converterConsole.error;
  const watcher = function (...args) {
    if (formatConsoleError(args).includes(PATH_FAILED_MESSAGE)) onFailure();
    return original.apply(converterConsole, args);
  };
  converterConsole.error = watcher;
  return () => { if (converterConsole.error === watcher) converterConsole.error = original; };
}

// ffmpeg (audio, video, many images) refuses to run on a page that is not cross-origin isolated
// ("can't run without multithreading!"). On a static host that is fixed by coi-serviceworker.js,
// and when that does not work (service workers blocked, an old browser) this says why.
export function isolationHint(win) {
  if (win?.crossOriginIsolated !== false) return '';
  return ' This page is not cross-origin isolated, which ffmpeg needs (the server must send the'
    + ' Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy headers, or service workers must be'
    + ' allowed for coi-serviceworker.js), so conversions that use ffmpeg cannot work here.';
}

// animation frames 
//
// Convert waits for animation frames all the time: after every step of a conversion
// (`await Promise.all([doConvert(...), rAF + rAF])`), after every failed step, and inside handlers
// (htmlToSvg, pptxRenderer, epub, and pdf.js, which draws a PDF page in chunks, ONE chunk PER
// FRAME). In a page you look at that is 60 frames a second. In our hidden iframe browsers
// throttle (Firefox: about 1 frame a second for invisible or off-screen frames) or stop them, so a
// complex PDF page takes minutes. The iframe's requestAnimationFrame is therefore replaced by a
// timer, which nothing throttles in a visible tab. Nothing in convert needs a real frame: it only
// uses them as "let the browser breathe", and the page is never shown.
const FRAME_MS = 16;
const patchedWindows = new WeakSet();

export function useTimerAnimationFrames(win) {
  if (patchedWindows.has(win) || typeof win.setTimeout !== 'function') return false;
  patchedWindows.add(win);
  let nextId = 1;
  const pending = new Map();   // id -> timer
  win.requestAnimationFrame = (callback) => {
    const id = nextId++;
    pending.set(id, win.setTimeout(() => {
      pending.delete(id);
      callback(win.performance?.now?.() ?? Date.now());
    }, FRAME_MS));
    return id;
  };
  win.cancelAnimationFrame = (id) => {
    const timer = pending.get(id);
    if (timer !== undefined) {
      win.clearTimeout(timer);
      pending.delete(id);
    }
  };
  return true;
}

// How many animation frames per second the window really gets (a visible page: about 60). Only
// used to log what the browser does to the converter, to see if the replacement above matters.
// Call it BEFORE useTimerAnimationFrames. `report(framesPerSecond)` is called once.
export function measureAnimationFrames(win, report, ms = 1000, graceMs = 1000) {
  const native = win.requestAnimationFrame;
  if (typeof native !== 'function' || typeof win.setTimeout !== 'function') return;
  const now = () => win.performance?.now?.() ?? Date.now();
  const started = now();
  let frames = 0;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    report(frames / ((now() - started) / 1000));
  };
  const tick = () => {
    frames++;
    if (now() - started < ms) native.call(win, tick);
    else finish();
  };
  native.call(win, tick);
  win.setTimeout(finish, ms + graceMs);   // frames that never come are a result too: 0
}

// Off screen, so nobody sees it, but laid out, IN the viewport, and not `visibility:hidden` or
// `display:none`: browsers treat those as "not shown" and throttle what runs in them. opacity 0,
// behind the page, no pointer events. It has a real size because some of convert's handlers render
// through the DOM and measure it.
export const CONVERTER_FRAME_STYLE =
  'position:fixed;left:0;top:0;width:1024px;height:768px;border:0;opacity:0;z-index:-1;pointer-events:none;';

// ---- loading the converter into a hidden iframe ----

async function startConverter(onStatus) {
  let installed = false;
  try {
    const response = await fetch(READY_URL, { cache: 'no-store' });
    installed = response.ok && typeof (await response.json()) === 'object';
  } catch {
    installed = false;   // 404, or the dev server answered with index.html
  }
  if (!installed) throw new ConverterNotInstalledError();

  const iframe = document.createElement('iframe');
  iframe.src = CONVERTER_URL;
  iframe.title = 'file converter (hidden)';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  // Not shown, but not hidden either: see CONVERTER_FRAME_STYLE.
  iframe.setAttribute('inert', '');
  iframe.style.cssText = CONVERTER_FRAME_STYLE;
  document.body.append(iframe);

  try {
    return await waitUntilReady(iframe, onStatus);
  } catch (error) {
    iframe.remove();
    throw error;
  }
}

// The converter is ready when it has logged READY_MESSAGE. The iframe can also reload itself once
// (convert's mini-coi.js registers a service worker for cross-origin isolation), so the window is
// looked at again on every tick. If the message was missed (it is logged right after start-up),
// "has its functions and its format list, and has had them for STABLE_MS" is good enough.
function waitUntilReady(iframe, onStatus) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const hooked = new WeakSet();
    const hookedConsole = new WeakSet();
    const announced = new WeakSet();
    const errors = [];
    let candidate = null;
    let candidateSince = 0;
    let lastStatusSecond = -1;

    const timer = setInterval(() => {
      const now = Date.now();
      let missing = [];

      try {
        const win = iframe.contentWindow;
        if (!win || win.location.href === 'about:blank') return;

        if (win.document?.getElementById?.('canvas')) {
          return finish(
            reject,
            new Error(
              'The server did not serve convert/index.html and instead returned this app\'s own page. '
              + 'Run "bun run build:convert" to build the converter.',
            ),
          );
        }

        if (!hooked.has(win)) {
          hooked.add(win);
          measureAnimationFrames(win, (fps) => {
            console.info(`[convert-adapter] the converter window gets ${fps.toFixed(1)} animation frames per second `
              + '(a visible page gets about 60). Its animation frames are timers, so conversions do not wait for them.');
          });
          useTimerAnimationFrames(win);
        }
        if (win.console && !hookedConsole.has(win)) {
          hookedConsole.add(win);
          if (typeof win.console.log === 'function') {
            const log = win.console.log.bind(win.console);
            win.console.log = (...args) => {
              if (args[0] === READY_MESSAGE) announced.add(win);
              return log(...args);
            };
          }
          if (typeof win.console.error === 'function') {
            const origError = win.console.error.bind(win.console);
            win.console.error = (...args) => {
              const message = formatConsoleError(args).trim();
              if (message) errors.push(message);
              return origError(...args);
            };
          }
        }

        const hasFn = typeof win.tryConvertByTraversing === 'function';
        const hasFormats = Array.isArray(win.handlerDefs) && win.handlerDefs.length > 0;
        const hasGraph = Boolean(win.traversionGraph);

        if (!hasFn) missing.push('the converter functions');
        if (!hasFormats) missing.push('the list of formats');
        if (!hasGraph) missing.push('the search graph');

        const hasParts = hasFn && hasFormats && hasGraph;
        if (hasParts && announced.has(win)) return finish(resolve, win);
        if (hasParts) {
          if (candidate !== win) { candidate = win; candidateSince = now; }
          if (now - candidateSince >= STABLE_MS) return finish(resolve, win);
        } else {
          candidate = null;
        }
      } catch {
        // the window is being replaced (navigation or reload), look again on the next tick
      }

      const elapsedMs = now - started;
      const elapsedSec = Math.floor(elapsedMs / 1000);
      if (missing.length > 0 && elapsedSec > lastStatusSecond) {
        lastStatusSecond = elapsedSec;
        onStatus?.(`Starting the converter… ${elapsedSec} s (waiting for ${missing.join(', ')})`);
      }

      if (elapsedMs > loaderSettings.startTimeoutMs) {
        const waitingPart = missing.length > 0 ? ` (waiting for ${missing.join(', ')})` : '';
        const errorsPart = errors.length > 0 ? ` Errors inside it: ${errors.join('; ')}.` : '';
        finish(reject, new Error(`The file converter did not start in time${waitingPart}.${errorsPart}`));
      }
    }, POLL_MS);

    function finish(settle, value) {
      clearInterval(timer);
      settle(value);
    }
  });
}

let converterWindow = null;   // Promise<Window> of the loaded converter

function getConverterWindow(signal, onStatus) {
  converterWindow ??= startConverter(onStatus).catch((error) => {
    converterWindow = null;   // a failed start can be tried again
    throw error;
  });
  if (!signal) return converterWindow;
  // a caller that is no longer interested stops waiting, the converter keeps loading
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    converterWindow.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

// ---- the adapter ----

// `loadWindow` is only replaced in tests.
export function createConvertAdapter({ loadWindow = getConverterWindow, log = (...args) => console.info(...args) } = {}) {
  // convert keeps state for one search in module variables, so two conversions must not overlap
  let queue = Promise.resolve();

  async function run(file, targetExt, { signal, onStatus }) {
    throwIfAborted(signal);
    onStatus?.('Loading the converter…');
    const win = await loadWindow(signal, onStatus);
    throwIfAborted(signal);
    useTimerAnimationFrames(win);   // also when the window was reloaded after it was hooked

    const target = findTargetNode(win.handlerDefs, targetExt);
    if (!target) throw new Error(`The converter cannot make .${targetExt} files.`);
    const candidates = candidateSourceFormats(win.handlerDefs, file);
    if (candidates.length === 0) {
      const ext = fileExtension(file.name);
      throw new Error(ext ? `The converter does not know the .${ext} format.` : 'The converter cannot tell what kind of file this is (no extension).');
    }

    const buffer = await file.arrayBuffer();
    throwIfAborted(signal);
    const startedAt = Date.now();
    let failures = 0;

    // One status line for the whole conversion: the file, which attempt it is, how long it has been
    // running, and (when it is slow) why that is not a bug. Nothing else is shown while convert
    // works, so without the elapsed time a 1 minute audio conversion looks like a frozen page.
    const statusLine = () => {
      const elapsed = Date.now() - startedAt;
      let line = `Converting ${file.name}…`;
      if (failures > 0) line += ` (attempt ${Math.min(failures + 1, conversionLimits.maxPathFailures)} of ${conversionLimits.maxPathFailures})`;
      if (elapsed >= conversionLimits.statusEveryMs * 2) line += ` ${Math.floor(elapsed / 1000)} s`;
      if (elapsed >= conversionLimits.slowHintAfterMs) {
        line += ' · Some conversions are slow with the converter library (audio and large files can take a minute or more). Still working…';
      }
      return line;
    };
    onStatus?.(statusLine());
    const ticker = onStatus ? setInterval(() => onStatus(statusLine()), conversionLimits.statusEveryMs) : null;

    // `search` is what convert sees. It stops when the caller aborts, when too many routes have
    // failed, or when the conversion takes too long.
    const search = new AbortController();
    let gaveUp = null;   // the message for the user, set when WE stopped the search
    const giveUp = (message) => {
      if (gaveUp || search.signal.aborted) return;
      gaveUp = message;
      search.abort(new DOMException('The conversion was stopped.', 'AbortError'));
    };
    const onCallerAbort = () => search.abort(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', onCallerAbort, { once: true });

    const stopWatching = watchPathFailures(win, () => {
      failures++;
      onStatus?.(statusLine());
      if (failures >= conversionLimits.maxPathFailures) {
        giveUp(`Something went wrong: the converter tried ${failures} ways to turn ${file.name} into .${targetExt} and none worked. Try a different file.${isolationHint(win)}`);
      }
    });
    const timer = setTimeout(() => {
      giveUp(`Something went wrong: converting ${file.name} took too long. Try a different file.${isolationHint(win)}`);
    }, conversionLimits.timeoutMs);

    try {
      let lastError = null;
      for (const from of candidates) {
        if (gaveUp) break;
        throwIfAborted(signal);
        // A new copy for every try, in the converter's own realm (its handlers check
        // `instanceof Uint8Array`): convert hands the buffer to a worker, which empties it here.
        const input = { name: file.name, bytes: new win.Uint8Array(buffer.slice(0)) };
        try {
          const result = await win.tryConvertByTraversing([input], from, target, { abort: search.signal });
          const output = result?.files?.[0];
          if (output?.bytes?.length) {
            log(`[convert-adapter] ${file.name} -> .${targetExt} in ${((Date.now() - startedAt) / 1000).toFixed(1)} s `
              + `(${failures} failed route${failures === 1 ? '' : 's'}, from ${from.handler.name}/${from.format.format})`);
            return { name: output.name, bytes: new Uint8Array(output.bytes) };   // copy into this realm
          }
        } catch (error) {
          throwIfAborted(signal);
          lastError = error;
        }
      }
      if (gaveUp) throw new ConversionGaveUpError(gaveUp);
      throw new Error((lastError?.message || `The converter found no way to turn ${file.name} into .${targetExt}.`) + isolationHint(win));
    } finally {
      clearTimeout(timer);
      clearInterval(ticker);
      stopWatching();
      signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  return {
    convertFile(file, targetExt, options = {}) {
      const job = queue.then(() => run(file, targetExt, options));
      queue = job.catch(() => {});
      return job;
    },
  };
}

const adapter = createConvertAdapter();

/** Converts a File to `targetExt` ('png' | 'obj'). Resolves with convert's FileData { name, bytes }. */
export const convertFile = adapter.convertFile;