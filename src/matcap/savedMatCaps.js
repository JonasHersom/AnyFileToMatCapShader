// Responsibility: the MatCaps the user saved from the generator, kept in the browser (IndexedDB)
// so they are still there after the page is closed. It stores finished PNGs only (the lit sphere,
// like the built-in ones), not the file or the settings they were made from.
//
// The store talks to a small backend ({ getAll, put, delete }, all async) so that the logic can
// be tested in Node. openSavedMatCaps() picks IndexedDB, and falls back to memory (kept until the
// page is closed) when the browser does not allow it, e.g. some private-browsing modes.

export const SAVED_ID_PREFIX = 'saved-';

// "Report" -> "Report", and if that is taken "Report 2", "Report 3", ...
export function uniqueName(base, existingNames) {
  const taken = new Set(existingNames.map(name => name.toLowerCase()));
  const clean = (base || '').trim() || 'MatCap';
  if (!taken.has(clean.toLowerCase())) return clean;
  for (let n = 2; ; n++) {
    const candidate = `${clean} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function createMemoryBackend() {
  const records = new Map();
  return {
    async getAll() { return [...records.values()]; },
    async put(record) { records.set(record.id, record); },
    async delete(id) { records.delete(id); },
  };
}

const DB_NAME = 'anyfile-to-matcap';
const STORE_NAME = 'saved-matcaps';

const request = (idbRequest) => new Promise((resolve, reject) => {
  idbRequest.onsuccess = () => resolve(idbRequest.result);
  idbRequest.onerror = () => reject(idbRequest.error);
});

// Rejects when IndexedDB is missing or blocked.
export async function createIndexedDbBackend(indexedDB = globalThis.indexedDB) {
  if (!indexedDB) throw new Error('This browser has no IndexedDB.');
  const opening = indexedDB.open(DB_NAME, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
  const database = await request(opening);

  const store = (mode) => database.transaction(STORE_NAME, mode).objectStore(STORE_NAME);
  return {
    getAll: () => request(store('readonly').getAll()),
    put: (record) => request(store('readwrite').put(record)),
    delete: (id) => request(store('readwrite').delete(id)),
  };
}

export function createSavedMatCapStore(backend, { persistent = true } = {}) {
  return {
    persistent,   // false: kept only until the page is closed

    // [{ id, name, created, blob }], oldest first
    async list() {
      const records = await backend.getAll();
      return records.filter(r => r && r.blob && typeof r.id === 'string').sort((a, b) => a.created - b.created);
    },

    async add(name, blob) {
      const record = {
        id: `${SAVED_ID_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        created: Date.now(),
        blob,
      };
      await backend.put(record);
      return record;
    },

    async remove(id) {
      await backend.delete(id);
    },
  };
}

export async function openSavedMatCaps(indexedDB = globalThis.indexedDB) {
  try {
    return createSavedMatCapStore(await createIndexedDbBackend(indexedDB));
  } catch {
    return createSavedMatCapStore(createMemoryBackend(), { persistent: false });
  }
}
