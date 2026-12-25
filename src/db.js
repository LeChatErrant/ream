// -------------------------------------------------------------------------
// Storage — one IndexedDB database, five object stores:
//   books    (keyPath id)      the imported .epub: bytes + parsed metadata
//   series   (keyPath id)      a named ordered group of book ids
//   progress (keyPath bookId)  per-book reading position + finished flag
//   stats    (keyPath id)      reading time per book per day ("day|bookId")
//   kv       (plain key/value) misc app state (ui prefs, legacy migration)
// This module is the only place that talks to IndexedDB; everything above it
// works through the small get/put/delete helpers exported here — and the two
// whole-library ones backups use (src/backup.js): dumpStores and writeStores.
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
// Read-change-write of several records in one transaction, so a write made
// meanwhile by another window is seen, not overwritten: `change(key, stored)`
// (stored: undefined when missing) returns the record to put, or nothing to leave it.
export const dbUpdateMany = (store, keys, change) =>
  tx(store, "readwrite", (os) => {
    for (const key of keys) {
      const get = os.get(key);
      get.onsuccess = () => {
        const next = change(key, get.result);
        if (next) os.put(next);
      };
    }
  });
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

// ---- Whole-library reads and writes (backups, safety snapshots) ---------------
export const STORES = ["books", "series", "progress", "stats", "kv"];

/**
 * Every record of every store, in one read: { books, series, progress, stats,
 * kv: [[key, value]…] }. Opened at whatever version the database is at, without
 * upgrading it, so a safety snapshot taken at launch sees the data exactly as
 * the previous version of Ream left it.
 */
export function dumpStores() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME);
    // No database yet: opening created an empty one at version 1, which the
    // real open upgrades as usual.
    req.onsuccess = () => {
      const db = req.result;
      const out = { books: [], series: [], progress: [], stats: [], kv: [] };
      const names = STORES.filter((s) => db.objectStoreNames.contains(s));
      if (!names.length) {
        db.close();
        return resolve(out);
      }
      const t = db.transaction(names, "readonly");
      for (const name of names) {
        const os = t.objectStore(name);
        if (name === "kv") {
          const c = os.openCursor();
          c.onsuccess = () => {
            const cur = c.result;
            if (!cur) return;
            out.kv.push([cur.key, cur.value]);
            cur.continue();
          };
        } else {
          const r = os.getAll();
          r.onsuccess = () => (out[name] = r.result || []);
        }
      }
      t.oncomplete = () => {
        db.close();
        resolve(out);
      };
      t.onerror = t.onabort = () => {
        db.close();
        reject(t.error || new DOMException("The read was aborted.", "AbortError"));
      };
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Write a restore in one transaction — all of it or none. `put` maps each
 * store to the records to put (for kv, [key, value] pairs); `remove` to the
 * keys to delete.
 */
export function writeStores({ put = {}, remove = {} }) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(STORES, "readwrite");
        for (const name of STORES) {
          const os = t.objectStore(name);
          for (const key of remove[name] || []) os.delete(key);
          for (const rec of put[name] || []) {
            if (name === "kv") os.put(rec[1], rec[0]);
            else os.put(rec);
          }
        }
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new DOMException("The write was aborted.", "AbortError"));
      })
  );
}
