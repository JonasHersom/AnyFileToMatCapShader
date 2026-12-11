import test from 'node:test';
import assert from 'node:assert/strict';
import {
  uniqueName, createMemoryBackend, createSavedMatCapStore, openSavedMatCaps, SAVED_ID_PREFIX,
} from '../src/matcap/savedMatCaps.js';

test('uniqueName keeps a free name and numbers a taken one (ignoring case)', () => {
  assert.equal(uniqueName('Report', []), 'Report');
  assert.equal(uniqueName('Report', ['Report']), 'Report 2');
  assert.equal(uniqueName('Report', ['report', 'Report 2']), 'Report 3');
  assert.equal(uniqueName('  ', []), 'MatCap');
  assert.equal(uniqueName(undefined, ['MatCap']), 'MatCap 2');
});

test('saved MatCaps can be added, listed oldest first, and removed', async () => {
  const store = createSavedMatCapStore(createMemoryBackend());
  const a = await store.add('First', new Blob(['a']));
  await new Promise(r => setTimeout(r, 3));
  const b = await store.add('Second', new Blob(['b']));
  assert.ok(a.id.startsWith(SAVED_ID_PREFIX));
  assert.notEqual(a.id, b.id);
  assert.deepEqual((await store.list()).map(r => r.name), ['First', 'Second']);
  await store.remove(a.id);
  assert.deepEqual((await store.list()).map(r => r.name), ['Second']);
  await store.remove('does-not-exist');     // removing something that is gone is not an error
  assert.equal((await store.list()).length, 1);
});

test('the id is not one of the built-in ones, so a saved MatCap can never replace "clay"', async () => {
  const store = createSavedMatCapStore(createMemoryBackend());
  const { id } = await store.add('clay', new Blob(['a']));
  assert.notEqual(id, 'clay');
});

test('records without an image are ignored when listing (damaged data)', async () => {
  const backend = createMemoryBackend();
  await backend.put({ id: 'saved-x', name: 'broken', created: 1 });
  await backend.put({ id: 'saved-y', name: 'fine', created: 2, blob: new Blob(['y']) });
  const list = await createSavedMatCapStore(backend).list();
  assert.deepEqual(list.map(r => r.name), ['fine']);
});

test('without IndexedDB (or when it fails) the store still works, in memory, and says so', async () => {
  const none = await openSavedMatCaps(undefined);
  assert.equal(none.persistent, false);
  await none.add('x', new Blob(['x']));
  assert.equal((await none.list()).length, 1);

  const broken = { open() { throw new Error('blocked'); } };
  assert.equal((await openSavedMatCaps(broken)).persistent, false);
});
