// Responsibility: pick formats out of convert's format list. Pure functions on plain data (no
// DOM, no iframe), so they can be tested in Node.
//
// `handlerDefs` is convert's `window.handlerDefs`: [{ name, supportedFormats: [FileFormat] }].
// A FileFormat is { name, format, extension, mime, category, from, to, internal, ... }.
// The converter's path search wants "nodes": { handler, format }.

// What the app asks convert to make.
const TARGETS = {
  png: { mime: 'image/png', format: 'png' },
  obj: { mime: 'model/obj', format: 'obj' },
};

const MAX_CANDIDATES = 4;
const GENERIC_MIMES = new Set(['', 'application/octet-stream', 'text/plain']);

export function fileExtension(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

const idOf = (format) => `${format.mime}(${format.format})`;

// The formats `file` could be, best match first: same extension and MIME type, then the same
// extension, then the same MIME type. Within one rank the GENERIC format comes first, the one
// that is named like the extension (`json` for .json) before specialised ones that merely share
// the extension and MIME type (`csljson`, a citation list that pandoc reads, is also
// application/json and used to win just because pandoc comes first in convert's list).
// One entry per format (the first handler that reads it wins, that is convert's own priority).
// `file` is anything with a name and an optional MIME type.
export function candidateSourceFormats(handlerDefs, file) {
  const extension = fileExtension(file.name);
  const mime = (file.type ?? '').toLowerCase();
  const useMime = !GENERIC_MIMES.has(mime);

  const found = new Map();
  for (const handler of handlerDefs) {
    for (const format of handler.supportedFormats ?? []) {
      if (!format.from || format.mime === 'ANY') continue;
      const sameExtension = extension !== '' && format.extension?.toLowerCase() === extension;
      const sameMime = useMime && format.mime === mime;
      const rank = sameExtension && sameMime ? 0 : sameExtension ? 1 : sameMime ? 2 : -1;
      if (rank < 0) continue;
      const generic = extension !== '' && format.format?.toLowerCase() === extension ? 0 : 1;
      const id = idOf(format);
      if (!found.has(id)) found.set(id, { rank, generic, node: { handler, format } });
    }
  }
  return [...found.values()]
    .sort((a, b) => a.rank - b.rank || a.generic - b.generic)   // stable: handler order is kept otherwise
    .slice(0, MAX_CANDIDATES)
    .map(entry => entry.node);
}

// The node for the output: the first handler that can write `targetExt` ('png' | 'obj'), or null.
export function findTargetNode(handlerDefs, targetExt) {
  const target = TARGETS[targetExt];
  if (!target) throw new Error(`Unknown conversion target "${targetExt}".`);
  for (const handler of handlerDefs) {
    const format = handler.supportedFormats?.find(f => f.to && f.mime === target.mime && f.format === target.format);
    if (format) return { handler, format };
  }
  return null;
}
