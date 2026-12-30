// Imported and saved tab files, kept in this browser's IndexedDB. window.TabLibrary
(function () {
  'use strict';

  const DB_NAME = 'tab-player';
  const STORE = 'files';
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('openedAt', 'openedAt');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const result = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
      t.onerror = () => reject(t.error);
    });
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // entry: { id, name, title, artist, source, edited, size, bytes (ArrayBuffer), addedAt, updatedAt, openedAt }
  // updatedAt is when the content last changed (a restore passes the backup's value); backup compares it.
  async function put(entry) {
    const now = Date.now();
    const rec = Object.assign({ id: newId(), addedAt: now }, entry, { openedAt: now, size: entry.bytes.byteLength });
    if (!rec.updatedAt) rec.updatedAt = now;
    await tx('readwrite', (s) => s.put(rec));
    return rec;
  }

  async function get(id) {
    return tx('readonly', (s) => s.get(id));
  }

  async function touch(id) {
    const rec = await get(id);
    if (rec) { rec.openedAt = Date.now(); await tx('readwrite', (s) => s.put(rec)); }
    return rec;
  }

  // newest first, without the file bytes
  // title and artist read from the score, for the start screen; leaves updatedAt alone so backup does not re-upload
  async function setMeta(id, meta) {
    const rec = await get(id);
    if (!rec || (rec.title === meta.title && rec.artist === meta.artist)) return;
    Object.assign(rec, { title: meta.title, artist: meta.artist });
    await tx('readwrite', (s) => s.put(rec));
  }

  async function list() {
    const all = await tx('readonly', (s) => s.getAll());
    return all
      .map(({ bytes, ...meta }) => meta)
      .sort((a, b) => b.openedAt - a.openedAt);
  }

  async function remove(id) {
    await tx('readwrite', (s) => s.delete(id));
  }

  // One unsaved song, kept apart from the library so it is never listed or backed up.
  let draftDb = null;
  async function draftTx(mode, fn) {
    if (!draftDb) {
      draftDb = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME + '-draft', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('draft');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    const db = await draftDb;
    return new Promise((resolve, reject) => {
      const t = db.transaction('draft', mode);
      const req = fn(t.objectStore('draft'));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
    });
  }
  const draft = {
    get: () => draftTx('readonly', (s) => s.get('current')),
    put: (value) => draftTx('readwrite', (s) => s.put(value, 'current')),
    clear: () => draftTx('readwrite', (s) => s.delete('current')),
  };

  window.TabLibrary = { put, get, touch, setMeta, list, remove, draft };
})();
