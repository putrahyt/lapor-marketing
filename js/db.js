// IndexedDB sederhana: semua data tersimpan di perangkat (bisa offline)
const DB_NAME = 'laporan-marketing';
const DB_VER = 4;
let _db;

function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('reports')) {
        const s = db.createObjectStore('reports', { keyPath: 'id' });
        s.createIndex('kategori', 'kategori');
        s.createIndex('tanggal', 'tanggal');
      }
      if (!db.objectStoreNames.contains('files')) {
        const s = db.createObjectStore('files', { keyPath: 'id' });
        s.createIndex('reportId', 'reportId');
        s.createIndex('status', 'status');
      }
      if (!db.objectStoreNames.contains('mahasiswa')) db.createObjectStore('mahasiswa', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('jenis')) db.createObjectStore('jenis', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kategori')) db.createObjectStore('kategori', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('siswa')) db.createObjectStore('siswa', { keyPath: 'id' });
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const db = {
  all: (store) => tx(store, 'readonly', (s) => reqP(s.getAll())),
  get: (store, key) => tx(store, 'readonly', (s) => reqP(s.get(key))),
  put: (store, val) => tx(store, 'readwrite', (s) => reqP(s.put(val))),
  putMany: (store, vals) => tx(store, 'readwrite', (s) => { vals.forEach((v) => s.put(v)); }),
  del: (store, key) => tx(store, 'readwrite', (s) => reqP(s.delete(key))),
  clear: (store) => tx(store, 'readwrite', (s) => reqP(s.clear())),
  byIndex: (store, index, value) => tx(store, 'readonly', (s) => reqP(s.index(index).getAll(value))),
  async meta(key, fallback) { const r = await this.get('meta', key); return r ? r.value : fallback; },
  setMeta(key, value) { return this.put('meta', { key, value }); },
};
