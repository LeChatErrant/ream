// -------------------------------------------------------------------------
// Storage — one IndexedDB database, five object stores:
//   books    (keyPath id)      the imported .epub: bytes + parsed metadata
//   series   (keyPath id)      a named ordered group of book ids
//   progress (keyPath bookId)  per-book reading position + finished flag
//   stats    (keyPath id)      reading time per book per day ("day|bookId")
//   kv       (plain key/value) misc app state (ui prefs, legacy migration)
// This module is the only place that talks to IndexedDB; everything above it
// works through the small get/put/delete helpers exported here.
// -------------------------------------------------------------------------
// Pre-rename name, kept on purpose: changing it would orphan existing libraries.
const DB_NAME = "webnovel-reader";
const DB_VERSION = 3;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("books")) db.createObjectStore("books", { keyPath: "id" });
      if (!db.objectStoreNames.contains("series")) db.createObjectStore("series", { keyPath: "id" });
      if (!db.objectStoreNames.contains("progress")) db.createObjectStore("progress", { keyPath: "bookId" });
      if (!db.objectStoreNames.contains("stats")) db.createObjectStore("stats", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function tx(store, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const os = t.objectStore(store);
        const out = fn(os);
        // A request resolves to its result — undefined for a missing key, never
        // the request object itself.
        t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
        t.onerror = () => reject(t.error);
        // A write refused at commit (storage full: QuotaExceededError) aborts
        // the transaction without an error event — without this the promise
        // would never settle and the caller (an import) would wait forever.
        t.onabort = () => reject(t.error || new DOMException("The write was aborted.", "AbortError"));
      })
  );
}
export const dbGetAll = (store) => tx(store, "readonly", (os) => os.getAll());
export const dbPut = (store, value) => tx(store, "readwrite", (os) => os.put(value));
// Several puts in one transaction (all or nothing).
export const dbPutMany = (store, values) => tx(store, "readwrite", (os) => values.forEach((v) => os.put(v)));
export const dbDelete = (store, key) => tx(store, "readwrite", (os) => os.delete(key));
export const kvGet = (key) => tx("kv", "readonly", (os) => os.get(key));
export const kvSet = (key, value) => tx("kv", "readwrite", (os) => os.put(value, key));
export const kvDelete = (key) => tx("kv", "readwrite", (os) => os.delete(key));
// Every [key, value] of a store (for the kv store, whose keys aren't in its values).
export const dbEntries = (store) =>
  openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const out = [];
        const req = db.transaction(store, "readonly").objectStore(store).openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return resolve(out);
          out.push([c.key, c.value]);
          c.continue();
        };
        req.onerror = () => reject(req.error);
      })
  );
