/* File handles are structured-cloned in extension-origin IndexedDB. */
globalThis.MapDB = {
  async open(trace = () => {}) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('round-saver', 1);
      trace('opening IndexedDB');
      req.onblocked = () => trace('IndexedDB open blocked by another connection');
      req.onupgradeneeded = () => req.result.createObjectStore('settings');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async get(key, trace = () => {}) {
    const db = await this.open(trace);
    try { return await new Promise((resolve, reject) => {
      const tx = db.transaction('settings');
      const req = tx.objectStore('settings').get(key);
      trace('reading saved file handle from IndexedDB');
      tx.onabort = () => reject(tx.error || new Error('Reading map settings was interrupted. Retry the save.'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }); } finally { db.close(); }
  },
  async set(key, value, trace = () => {}, signal) {
    const db = await this.open(trace);
    try { await new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const tx = db.transaction('settings', 'readwrite');
      const abort = () => { try { tx.abort(); } catch {} };
      signal?.addEventListener('abort', abort, {once: true});
      tx.objectStore('settings').put(value, key);
      trace('waiting for IndexedDB transaction to commit');
      tx.oncomplete = () => { signal?.removeEventListener('abort', abort); resolve(); };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => { signal?.removeEventListener('abort', abort); reject(tx.error || new Error('Storage transaction aborted.')); };
    }); } finally { db.close(); }
  }
};
