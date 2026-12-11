// Minimal promise wrapper around IndexedDB. All user data stays on the device.
const DB = (() => {
  const NAME = 'toefl-prep';
  const VERSION = 2;
  const STORES = {
    srs: 'wordId',        // spaced-repetition state per vocab word
    attempts: 'id',       // every graded answer (reading)
    drafts: 'id',         // writing drafts
    settings: 'key',      // key/value settings
    content: 'kind',      // imported content packs by kind
    recordings: 'id'      // speaking recordings (audio blobs)
  };
  let dbp;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const [name, keyPath] of Object.entries(STORES)) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const result = fn(s);
      t.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
      t.onerror = () => reject(t.error);
    });
  }

  return {
    get: (store, key) => tx(store, 'readonly', s => s.get(key)),
    all: (store) => tx(store, 'readonly', s => s.getAll()),
    put: (store, value) => tx(store, 'readwrite', s => s.put(value)),
    putMany: (store, values) => tx(store, 'readwrite', s => values.forEach(v => s.put(v))),
    del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
    clear: (store) => tx(store, 'readwrite', s => s.clear()),
    stores: Object.keys(STORES),
    // Ask the browser not to evict our data under storage pressure.
    persist: async () => (navigator.storage && navigator.storage.persist) ? navigator.storage.persist() : false
  };
})();
