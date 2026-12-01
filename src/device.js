// =========================================================================
// Device — two quiet asks of the browser, both about keeping reading safe:
//
//   • Persistent storage — the whole library (books, progress, proofreading)
//     lives in IndexedDB, which the browser may evict under storage pressure
//     unless the origin is marked persistent. We ask once at boot, silently
//     (a no-op when already granted). The Settings screen's General tab
//     shows whether it was granted, and can ask again.
//
//   • Screen wake lock — while you are actively reading, the phone shouldn't
//     dim halfway through a chapter. Reading activity (scrolls, taps) holds a
//     wake lock; after the Settings screen's "Keep the screen awake" time
//     (2 / 5 / 10 minutes — 5 by default — or always) without any, it is
//     released and the system's own auto-lock takes over again, so a reader
//     left open on the table doesn't burn the battery. The browser drops the
//     lock whenever the page is hidden; the next activity (or coming back to
//     the page) simply takes it again.
// =========================================================================
import { ui } from "./state.js";
import { awakeMs } from "./lib/reader-prefs.js";

let lock = null; // the live WakeLockSentinel, if any
let requesting = false; // a request is in flight — don't stack another
let idleTimer = 0;

/** Note reading activity: hold the screen awake for the next stretch (ui.keepAwake). */
export function keepAwake() {
  if (!("wakeLock" in navigator) || document.hidden) return;
  // Only reading counts — a late scroll from the reader being torn down must
  // not take the lock again on the screen we just went back to.
  if (document.getElementById("app").dataset.route !== "reader") return;
  clearTimeout(idleTimer);
  const ms = awakeMs(ui.keepAwake);
  // "Always": held until the reader closes (a non-zero idleTimer means held).
  idleTimer = ms === Infinity ? -1 : setTimeout(releaseWakeLock, ms);
  if (lock || requesting) return;
  requesting = true;
  navigator.wakeLock
    .request("screen")
    .then((sentinel) => {
      lock = sentinel;
      // Fired when we release it, and when the browser drops it (page hidden).
      sentinel.addEventListener("release", () => {
        if (lock === sentinel) lock = null;
      });
      // Idle ran out (or the reader closed) while the request was pending.
      if (!idleTimer) releaseWakeLock();
    })
    .catch(() => {}) // battery saver, unsupported context — just let it dim
    .finally(() => {
      requesting = false;
    });
}

/** Let the screen dim again (reader closed, or idle). */
export function releaseWakeLock() {
  clearTimeout(idleTimer);
  idleTimer = 0;
  const l = lock;
  lock = null;
  l?.release().catch(() => {});
}

/** Ask the browser to never evict the library's storage. */
export async function ensurePersistentStorage() {
  const s = navigator.storage;
  if (!s?.persisted || !s.persist) return;
  if (!(await s.persisted().catch(() => false))) await s.persist().catch(() => {});
}

/**
 * Whether the library's storage is persistent: true / false, or null when the
 * browser can't say (no StorageManager) — the Settings screen's Storage section.
 */
export async function storagePersisted() {
  const s = navigator.storage;
  if (!s?.persisted) return null;
  return s.persisted().catch(() => null);
}

/** Ask for persistent storage now (Settings' "Protect"); resolves to whether it is. */
export async function requestPersistentStorage() {
  const s = navigator.storage;
  if (!s?.persist) return false;
  return s.persist().catch(() => false);
}

/** The browser's estimate of the origin's usage and quota, or null when it has none. */
export async function storageEstimate() {
  const s = navigator.storage;
  if (!s?.estimate) return null;
  return s.estimate().catch(() => null);
}
