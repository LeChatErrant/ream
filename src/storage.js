// =========================================================================
// Storage measurement — gathers everything Ream keeps on the device for the
// Settings screen's Storage section: the browser's estimate, every IndexedDB
// store, localStorage and the service worker's caches (the offline app). The
// sums are src/lib/storage.js's; this module only reads. Run each time the
// General tab is shown — it reads the whole library's records, so it is not
// for anything that runs often.
// =========================================================================
import { books, series } from "./state.js";
import { dbGetAll, dbEntries } from "./db.js";
import { storageEstimate } from "./device.js";
import { storageBreakdown } from "./lib/storage.js";
import { snapshotRecords } from "./backup.js";

const safe = (p, fallback) => p.catch(() => fallback);

function localEntries() {
  try {
    return Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]);
  } catch {
    return [];
  }
}

// What the service worker's caches hold (the precached app, and anything
// an older version left there). Null when there are no caches.
async function offlineFiles() {
  if (!("caches" in self)) return null;
  let bytes = 0;
  let files = 0;
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (!res) continue;
      // The body as kept, not content-length: a compressed download's header
      // gives the size on the wire.
      bytes += (await res.blob()).size;
      files++;
    }
  }
  return { bytes, files };
}

/** Measure everything; resolves to storageBreakdown()'s figures. */
export async function measureStorage() {
  const [estimate, progress, stats, kv, offline, snapshots] = await Promise.all([
    storageEstimate(),
    safe(dbGetAll("progress"), []),
    safe(dbGetAll("stats"), []),
    safe(dbEntries("kv"), []),
    safe(offlineFiles(), null),
    safe(snapshotRecords(), []),
  ]);
  return storageBreakdown(estimate, { books, series, progress, stats, kv, local: localEntries(), offline, snapshots });
}
