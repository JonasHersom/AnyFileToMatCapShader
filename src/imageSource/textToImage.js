// Responsibility: the fallback for plain-text files (JSON, CSV, logs, source code, ...). When
// convert cannot turn such a file into an image, the text itself is drawn onto a page, which is
// at least a MatCap with some texture in it, instead of an error.
//
// looksLikeText / prettyPrint / layoutText are pure (testable in Node); renderTextImage needs a
// browser (OffscreenCanvas).

export const TEXT_SAMPLE_BYTES = 256 * 1024;   // only the start of a big file is looked at
const MAX_TEXT_FILE_BYTES = 8 * 1024 * 1024;   // bigger "text" files are probably not meant for this

export const PAGE = { size: 1024, margin: 40, fontPx: 15, lineHeight: 20 };

// Is this (the first bytes of) a text file? UTF-8 that decodes without errors, with no NUL
// bytes and hardly any other control characters (tab, line feeds and ESC are fine).
export function looksLikeText(bytes) {
  if (bytes.length === 0) return false;
  let control = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 27) control++;
  }
  if (control > bytes.length * 0.02) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    // a sample cut in the middle of a multi-byte character is still text
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, Math.max(0, bytes.length - 3)));
      return true;
    } catch {
      return false;
    }
  }
}

// JSON is indented so that it looks like a document, everything else stays as it is.
export function prettyPrint(text, fileName = '') {
  if (!/\.(json|geojson|webmanifest)$/i.test(fileName)) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

// Cuts text into lines of at most `columns` characters and at most `rows` lines. Long lines are
// wrapped, tabs become two spaces, and an overlong text ends with an ellipsis.
export function layoutText(text, columns, rows) {
  const lines = [];
  for (const raw of text.replace(/\r\n?/g, '\n').replaceAll('\t', '  ').split('\n')) {
    if (raw.length === 0) lines.push('');
    for (let i = 0; i < raw.length; i += columns) lines.push(raw.slice(i, i + columns));
    if (lines.length > rows) break;
  }
  if (lines.length <= rows) return lines;
  const kept = lines.slice(0, rows);
  kept[rows - 1] = '…';
  return kept;
}

/**
 * Reads the start of the file and, if it is text, returns it ready to draw. Resolves to null for
 * anything that is not (clearly) text.
 * @param {File} file
 * @returns {Promise<string | null>}
 */
export async function readTextForImage(file) {
  if (file.size === 0 || file.size > MAX_TEXT_FILE_BYTES) return null;
  const bytes = new Uint8Array(await file.slice(0, TEXT_SAMPLE_BYTES).arrayBuffer());
  if (!looksLikeText(bytes)) return null;
  const text = new TextDecoder('utf-8').decode(bytes);
  // pretty-printing needs the whole JSON, so only do it when the sample is the whole file
  return file.size <= TEXT_SAMPLE_BYTES ? prettyPrint(text, file.name) : text;
}

/** Draws text on a white page. Returns { bitmap, blob } (an ImageBitmap and a PNG for the preview). */
export async function renderTextImage(text) {
  const { size, margin, fontPx, lineHeight } = PAGE;
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#1d2330';
  context.font = `${fontPx}px ui-monospace, Menlo, Consolas, monospace`;
  context.textBaseline = 'top';

  const charWidth = context.measureText('M').width || fontPx * 0.6;
  const columns = Math.max(1, Math.floor((size - 2 * margin) / charWidth));
  const rows = Math.max(1, Math.floor((size - 2 * margin) / lineHeight));
  layoutText(text, columns, rows).forEach((line, i) => {
    context.fillText(line, margin, margin + i * lineHeight);
  });

  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  return { bitmap, blob };
}
