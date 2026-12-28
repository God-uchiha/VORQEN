'use strict';
// IndexedDB, private to the app.
const Store = (() => {
  const STORES = ['books', 'notes', 'stats', 'kv', 'cache'];
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('folio', 1);
    r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s, { keyPath: 'id' }));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(store, mode), req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  }
  const api = {
    get: (s, id) => run(s, 'readonly', o => o.get(id)),
    all: s => run(s, 'readonly', o => o.getAll()),
    put: (s, v) => run(s, 'readwrite', o => o.put(v)),
    del: (s, id) => run(s, 'readwrite', o => o.delete(id)),
    clear: s => run(s, 'readwrite', o => o.clear()),
    async setting(id, fallback) { const r = await api.get('kv', id); return r ? r.value : fallback; },
    set: (id, value) => api.put('kv', { id, value }),
    // Save catalog metadata without overwriting the reader's own state.
    async upsertBook(book, patch = {}) {
      const old = await api.get('books', book.id);
      const next = { addedAt: Date.now(), collections: [], ...book, ...old, ...patch };
      await api.put('books', next);
      return next;
    },
    async backup() {
      const out = { app: 'folio', version: 1, at: new Date().toISOString() };
      for (const s of STORES.filter(s => s !== 'cache')) out[s] = await api.all(s);
      return JSON.stringify(out);
    },
    // Merge: the newer copy of a book's reading state wins.
    async restore(text) {
      const data = JSON.parse(text);
      if (data.app !== 'folio' || data.version !== 1) throw new Error('Not a VORQEN backup');
      let n = 0;
      for (const b of data.books || []) {
        if (typeof b.id !== 'string') continue;
        const old = await api.get('books', b.id);
        if (!old || (b.readAt || 0) >= (old.readAt || 0)) { await api.put('books', b); n++; }
      }
      for (const s of ['notes', 'kv']) for (const r of data[s] || []) if (typeof r.id === 'string') await api.put(s, r);
      for (const r of data.stats || []) {
        const old = await api.get('stats', r.id);
        await api.put('stats', { id: r.id, seconds: Math.max(r.seconds || 0, old ? old.seconds : 0) });
      }
      return n;
    }
  };
  return api;
})();
