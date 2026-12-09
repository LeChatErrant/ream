// =========================================================================
// Backups and safety copies — the part that reads, writes and saves. What a
// backup holds and how it is laid back is src/lib/backup.js; the ZIP itself
// src/lib/zip.js; the screen is Settings › Storage (src/settings.js).
//
// A backup file is made on request — everything (books included) or the
// reading data alone — and handed over the way the device allows:
//   • a "Save as" picker where the browser has one (Chrome / Edge on a
//     computer, Chrome on Android — which offers Google Drive as a place);
//     the file picked is remembered, and the next backup goes over it,
//   • the share sheet on iPhone / iPad ("Save to Files" → iCloud Drive),
//     opened from a second tap once the file is ready (iOS only opens it
//     from a tap, and building the file takes longer than a tap lasts),
//   • a download otherwise.
// When the last one was made is kept for the reminder (Library footer).
//
// Safety copies: at the first launch of each new version — before any of its
// code touches the library — and before every restore, a copy of every record
// (not the book files) goes into a database of its own, `ream-safety`, so a
// bad update or a wrong restore can be undone from Settings. The copies stay
// on this device: they don't replace a backup.
// =========================================================================
import { dumpStores, writeStores } from "./db.js";
import { books, progressMap } from "./state.js";
import { flushStats } from "./stats.js";
import { zip, unzip } from "./lib/zip.js";
import {
  MANIFEST, KIND, buildBackup, checkManifest, filePaths, encode, decode, planRestore, reconcileSeries, backupFileName,
  isTransientLocal, isReamLocal, isDeviceKv, snapshotsToKeep, withoutFiles,
  doneChapters, backupStatus, chooseFrom,
} from "./lib/backup.js";

const VERSION = __APP_VERSION__;

// ---- The safety database ------------------------------------------------------
// Two stores: `snapshots` (keyPath id) and `meta` (lastVersion, lastBackup).
// Kept apart from the library so a restore never rolls these back.
const SAFETY_DB = "ream-safety";
function openSafety() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SAFETY_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function safety(store, mode, fn) {
  const db = await openSafety();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => {
      db.close();
      resolve(out instanceof IDBRequest ? out.result : out);
    };
    t.onerror = t.onabort = () => {
      db.close();
      reject(t.error || new DOMException("Aborted", "AbortError"));
    };
  });
}
// Also where src/cloud.js keeps the connected service.
export const metaGet = (k) => safety("meta", "readonly", (os) => os.get(k));
export const metaSet = (k, v) => safety("meta", "readwrite", (os) => os.put(v, k));
export const metaDelete = (k) => safety("meta", "readwrite", (os) => os.delete(k));

// ---- What's here ------------------------------------------------------------
function localPairs() {
  try {
    return Object.keys(localStorage)
      .filter(isReamLocal) // the origin is shared with other sites on the same host
      .map((k) => [k, localStorage.getItem(k)]);
  } catch {
    return [];
  }
}
// Everything, as stored — with the reading stats of the last minutes saved first.
async function gather() {
  await flushStats();
  return { db: await dumpStores(), local: localPairs() };
}

// ---- Last backup (the reminder) ----------------------------------------------
// { full: { at, bytes }, data: { at, bytes } } — either may be missing.
let last = null;
let lastLoaded = null;
export function loadLastBackup() {
  lastLoaded ||= metaGet("lastBackup")
    .then((v) => (last = v || {}))
    .catch(() => (last = {}));
  return lastLoaded;
}
/** The last backups made ({ full?, data? }); empty until loadLastBackup has run. */
export const lastBackup = () => last || {};
/** When the newest backup of either kind was made, or null. */
export const lastBackupAt = () => Math.max(0, last?.full?.at || 0, last?.data?.at || 0) || null;
const listeners = new Set();
export const onBackupChange = (fn) => listeners.add(fn);
// Each kind's last: when, how big, the books whose file it holds (full) and
// how many chapters were read then — for "books in no backup" and "chapters
// read since".
const readNow = () => doneChapters(Object.values(progressMap));
const filedIds = () => books.filter((b) => b.fileBlob instanceof Blob).map((b) => b.id);
async function noteBackup(kind, bytes, rec = {}) {
  await loadLastBackup();
  last = { ...last, [kind]: { at: Date.now(), bytes, done: readNow(), ...(kind === KIND.full ? { ids: filedIds() } : {}), ...rec } };
  await metaSet("lastBackup", last).catch(() => {});
  for (const fn of listeners) fn();
}
/** Record a backup made elsewhere than deliverBackup (one sent to the cloud). */
export const recordBackup = (kind, bytes) => noteBackup(kind, bytes);
/** Where backups stand here (src/lib/backup.js backupStatus). */
export const backupState = () => backupStatus({ last: lastBackup(), books, progress: Object.values(progressMap) });

// ---- Making a backup ----------------------------------------------------------
const ZIP_TYPES = [{ description: "Ream backup", accept: { "application/zip": [".zip"] } }];
const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isPhone = () => matchMedia("(pointer: coarse)").matches;

/**
 * How this device saves a backup: "picker" (asks where, before the file is
 * made), "share" (the file is made, then a tap opens the share sheet) or
 * "download".
 */
export function saveMethod() {
  if (typeof window.showSaveFilePicker === "function") return "picker";
  if (isIOS() && typeof navigator.share === "function") return "share";
  return "download";
}
/**
 * Where a backup ends up before any was saved — and what to do so it is safe
 * off this device: { how: "picker" | "share" | "download", title, sub }.
 */
export function saveWhere() {
  const how = saveMethod();
  const phone = isPhone() || isIOS();
  const title = how === "download" ? "Your Downloads folder" : "You choose where it goes";
  let sub;
  if (isIOS()) sub = "Choose “Save to Files”, then iCloud Drive, so it’s safe even if you lose this device.";
  else if (how === "picker" && phone) sub = "Pick Google Drive, so it’s safe even if you lose this phone.";
  else if (how === "picker") sub = "Pick a cloud folder or another drive, so it’s safe even if this computer fails.";
  else if (phone) sub = "Move it to Google Drive or a computer afterwards, so it’s safe even if you lose this phone.";
  else sub = "Move it to a cloud folder or another drive afterwards.";
  return { how, title, sub };
}

// ---- The place a backup was saved last (picker devices) ----------------------
// Where the browser has a "Save as" picker, the file chosen is remembered per
// kind (its handle, in the safety database) and the next backup of that kind
// is written over it — no picker — as long as the browser still lets Ream
// write there (Chrome may ask "Allow?" again, inside the tap). The picker
// comes back when it doesn't, when the file is gone, or on "Change".
// One file per kind, kept current: the name has no date.
const placeKey = (kind) => `saveTo:${kind}`;
const places = {}; // kind → FileSystemFileHandle | null, once loaded
const reused = new WeakSet(); // handles handed out from memory, not from the picker
const pickerName = (kind) => (kind === KIND.data ? "Ream reading data.zip" : "Ream backup.zip");
const isHandle = (h) => h?.kind === "file" && typeof h.createWritable === "function";

/** Load the remembered places (when Storage is shown, so a tap finds them at once). */
export async function loadPlaces() {
  for (const kind of [KIND.full, KIND.data]) {
    if (kind in places) continue;
    const h = await metaGet(placeKey(kind)).catch(() => null);
    places[kind] = isHandle(h) ? h : null;
  }
  for (const fn of listeners) fn();
}
/** The name of the file the next backup of `kind` goes over, or null (it asks). */
export const rememberedPlace = (kind) => (saveMethod() === "picker" && places[kind]?.name) || null;
async function rememberPlace(kind, handle) {
  places[kind] = handle;
  await metaSet(placeKey(kind), handle).catch(() => {}); // a browser that can't store handles asks each time
}
async function forgetPlace(kind) {
  places[kind] = null;
  await metaDelete(placeKey(kind)).catch(() => {});
}

/**
 * Where to save (picker devices) — call inside the tap. Resolves to a file
 * handle (the remembered one when the browser lets Ream write there again,
 * else the one picked), null when cancelled, or undefined when this device
 * has no picker (or it failed): the file then goes by share or download.
 * `fresh` skips the remembered place ("Change").
 */
export async function pickSaveTarget(kind, { fresh = false } = {}) {
  if (saveMethod() !== "picker") return undefined;
  const known = fresh ? null : (places[kind] ?? (await loadPlaces(), places[kind]));
  if (known) {
    try {
      let perm = await known.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") perm = await known.requestPermission({ mode: "readwrite" });
      if (perm === "granted") {
        reused.add(known);
        return known;
      }
    } catch (e) {
      console.warn("Remembered place:", e);
    }
  }
  try {
    return await window.showSaveFilePicker({ suggestedName: places[kind]?.name || pickerName(kind), types: ZIP_TYPES });
  } catch (e) {
    if (e?.name === "AbortError") return null;
    console.warn("Save picker:", e);
    return undefined;
  }
}
/** Whether this handle is the remembered place, written over without asking. */
export const isRememberedPlace = (handle) => !!handle && reused.has(handle);

/**
 * Build a backup file. `onProgress(fraction)` follows the books being read.
 * @returns {Promise<File>}
 */
export async function makeBackup(kind, { onProgress } = {}) {
  const { db, local } = await gather();
  const { files } = buildBackup({ db, local, kind, version: VERSION });
  const archive = await zip(files, { onProgress: (done, total) => onProgress?.(total ? done / total : 1) });
  return new File([archive], backupFileName(kind), { type: "application/zip" });
}

function download(file) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/**
 * Hand a finished backup over: into the picked file, through the share sheet
 * (must be called from a tap) or as a download. Resolves to how it went —
 * "file", "share" or "download" — or null when the share sheet was dismissed.
 */
export async function deliverBackup(file, kind, handle) {
  let via;
  if (handle) {
    try {
      const w = await handle.createWritable();
      await w.write(file);
      await w.close();
    } catch (e) {
      // The remembered file was moved or deleted, or can't be written any more:
      // forget it, so the next tap asks where (a picker can't open from here).
      if (reused.has(handle)) {
        await forgetPlace(kind);
        throw new Error(`“${handle.name}” can’t be written any more (moved or deleted?). Tap Back up now again to choose where it goes.`, { cause: e });
      }
      throw e;
    }
    await rememberPlace(kind, handle);
    via = "file";
  } else if (saveMethod() === "share") {
    try {
      await navigator.share({ files: [file], title: file.name });
      via = "share";
    } catch (e) {
      if (e?.name === "AbortError") return null;
      download(file);
      via = "download";
    }
  } else {
    download(file);
    via = "download";
  }
  await noteBackup(kind, file.size);
  return via;
}

// ---- Restoring ----------------------------------------------------------------
/**
 * Open a backup file and read what it holds (nothing is changed yet).
 * @returns {Promise<{ manifest: object, entries: Map }>}
 */
export async function openBackup(file) {
  const entries = await unzip(file);
  const head = entries.get(MANIFEST);
  if (!head) throw new Error("This isn’t a Ream backup: it has no ream-backup.json.");
  let manifest;
  try {
    manifest = JSON.parse(await (await head.blob({ verify: true })).text());
  } catch (e) {
    throw new Error(e?.message?.includes("damaged") ? e.message : "This backup file is damaged.", { cause: e });
  }
  return { manifest: checkManifest(manifest), entries, file };
}

// Lay decoded records over the library, in one transaction, after a safety copy.
// `scope`: which kv / localStorage keys this restore may replace or remove
// (all, unless settings or proofreading were left out); `writeBooks`: false
// when the books were left out.
const ALL = { kv: () => true, local: () => true };
async function apply(records, local, reason, { scope = ALL, writeBooks = true } = {}) {
  const here = await gather();
  await saveSnapshot(reason, here);
  const plan = planRestore(records, here.db.books, { writeBooks });
  // The library as it will be, to tidy series against.
  const books = new Map(here.db.books.map((b) => [b.id, b]));
  for (const b of plan.books) books.set(b.id, b);
  const series = new Map(here.db.series.map((s) => [s.id, s]));
  for (const s of plan.series) series.set(s.id, s);
  const tidy = reconcileSeries([...books.values()], [...series.values()]);
  const putBooks = new Map(plan.books.map((b) => [b.id, b]));
  for (const b of tidy.books) putBooks.set(b.id, b);
  const putSeries = new Map(plan.series.map((s) => [s.id, s]));
  for (const s of tidy.series) putSeries.set(s.id, s);
  for (const id of tidy.removeSeries) putSeries.delete(id);
  // Settings and proofreading come back whole: a key the backup doesn't hold
  // was at its default there (a setting never changed), so it goes here too.
  const keepKv = new Set(plan.kv.map(([k]) => k));
  const removeKv = here.db.kv.map(([k]) => k).filter((k) => !keepKv.has(k) && !isDeviceKv(k) && scope.kv(k));

  await writeStores({
    put: {
      books: [...putBooks.values()],
      series: [...putSeries.values()],
      progress: plan.progress,
      stats: plan.stats,
      kv: plan.kv,
    },
    remove: { series: tidy.removeSeries, kv: removeKv },
  });
  try {
    // A reading-position mirror from before would win over the restored one
    // at the next launch. Ream's own switches (ream-…) come back whole, like
    // the settings; other keys on this origin aren't Ream's to touch.
    const restoredLocal = new Map((local || []).filter(([k]) => !isTransientLocal(k)));
    for (const k of Object.keys(localStorage))
      if (isTransientLocal(k) || (isReamLocal(k) && scope.local(k) && !restoredLocal.has(k))) localStorage.removeItem(k);
    for (const [k, v] of restoredLocal) localStorage.setItem(k, v);
  } catch {
    /* no localStorage: the proofreading switches stay as they are */
  }
  return { books: plan.books.length, ids: plan.books.map((b) => b.id), skipped: plan.skipped };
}

/**
 * Restore an opened backup. `onProgress(fraction)` follows the files being
 * checked. Resolves to { books, skipped: [titles] }; reload the app after.
 */
export async function restoreBackup({ manifest, entries, file }, { onProgress, choice } = {}) {
  const chosen = chooseFrom(manifest.db, manifest.local || [], choice);
  const wanted = filePaths(chosen.db); // only the files of what was chosen are read
  let total = 0;
  for (const p of wanted.keys()) total += entries.get(p)?.size || 0;
  let done = 0;
  onProgress?.(0);
  const files = new Map();
  for (const [path, { how, type }] of wanted) {
    const entry = entries.get(path);
    if (!entry) throw new Error(`This backup is incomplete: “${path}” is missing.`);
    const blob = await entry.blob({ verify: true, type });
    files.set(path, how === "blob" ? blob : await blob.arrayBuffer());
    done += entry.size;
    onProgress?.(total ? done / total : 1);
  }
  const out = await apply(decode(chosen.db, files), chosen.local, "restore", chosen);
  await noteRestored(manifest, file, out);
  return out;
}
// The file just restored is a backup too: on a new device, the books it
// brought back are in it, so they aren't "in no backup". Kept only when newer
// than the last backup made here.
async function noteRestored(manifest, file, out) {
  const at = Date.parse(manifest.createdAt);
  if (!at) return;
  await loadLastBackup();
  const kind = manifest.kind === KIND.data ? KIND.data : KIND.full;
  if ((last[kind]?.at || 0) >= at) return;
  // Books whose file this backup holds (restored or not), plus those the
  // last full backup already covered.
  const inFile = (manifest.db.books || []).filter((b) => b.fileBlob?.$ream === "blob").map((b) => b.id);
  const prev = last.full;
  const prevIds = !prev ? [] : prev.ids || books.filter((b) => (b.addedAt || 0) <= prev.at).map((b) => b.id);
  last = {
    ...last,
    [kind]: {
      at,
      bytes: file?.size || 0,
      done: null,
      ...(kind === KIND.full ? { ids: [...new Set([...prevIds, ...inFile, ...out.ids])] } : {}),
    },
  };
  await metaSet("lastBackup", last).catch(() => {});
}

// ---- Safety copies ------------------------------------------------------------
// Each copy's records are kept gzipped (`packed`: a Blob of their JSON) — the
// reading data is mostly text (proofreading above all) and shrinks about
// tenfold. Copies made before that (`data` / `local` as they were) are
// repacked in the background, and still restore as they are meanwhile.
const canPack = () => typeof CompressionStream === "function" && typeof DecompressionStream === "function";
async function pack(value) {
  const json = JSON.stringify(encode(value, () => "")); // no files in a safety copy
  return new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}
async function unpack(blob) {
  const text = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return decode(JSON.parse(text), new Map());
}
async function repackOld() {
  if (!canPack()) return;
  const old = (await listSnapshots()).filter((r) => !r.packed && r.data);
  for (const r of old) {
    const { data, local, ...rest } = r;
    const packed = await pack({ data, local });
    await safety("snapshots", "readwrite", (os) => os.put({ ...rest, packed }));
  }
}

async function saveSnapshot(reason, here, { fromVersion = null } = {}) {
  const { db, local } = here;
  if (!db.books.length && !db.progress.length && !db.stats.length) return null;
  const at = Date.now();
  const rec = {
    id: at,
    at,
    reason,
    version: VERSION,
    fromVersion,
    summary: { books: db.books.length, progress: db.progress.length },
  };
  const data = {
    books: db.books.map((b) => withoutFiles({ ...b, fileBlob: undefined, coverBlob: undefined })),
    series: db.series,
    progress: db.progress,
    stats: db.stats,
    kv: db.kv.filter(([k]) => !isDeviceKv(k)).map(([k, v]) => [k, withoutFiles(v)]),
  };
  if (canPack()) rec.packed = await pack({ data, local });
  else Object.assign(rec, { data, local });
  await safety("snapshots", "readwrite", (os) => os.put(rec));
  // Prune.
  const all = await listSnapshots();
  const keep = new Set(snapshotsToKeep(all));
  const drop = all.filter((s) => !keep.has(s.id)).map((s) => s.id);
  if (drop.length) await safety("snapshots", "readwrite", (os) => drop.forEach((id) => os.delete(id)));
  repackOld().catch((e) => console.warn("Safety copies:", e)); // not waited for: a launch needn't
  return rec;
}

/**
 * At launch, before anything else reads the library: a safety copy when this
 * is the first launch of a new version. Never throws.
 */
export async function snapshotOnUpdate() {
  try {
    const seen = await metaGet("lastVersion");
    if (seen === VERSION) return;
    await saveSnapshot("update", { db: await dumpStores(), local: localPairs() }, { fromVersion: seen || null });
    await metaSet("lastVersion", VERSION);
  } catch (err) {
    console.warn("Safety copy:", err);
  }
}

/** The safety copies, newest first: { id, at, reason, version, fromVersion, summary, bytes }. */
export async function listSnapshots() {
  const all = (await safety("snapshots", "readonly", (os) => os.getAll())) || [];
  return all.sort((a, b) => b.at - a.at);
}

/** Put a safety copy back (a copy of now is taken first). Reload the app after. */
export async function restoreSnapshot(id) {
  const rec = await safety("snapshots", "readonly", (os) => os.get(id));
  if (!rec) throw new Error("This safety copy is gone.");
  const { data, local } = rec.packed ? await unpack(rec.packed) : rec;
  return apply(data, local, "restore");
}

/** Every safety copy's records, for the Storage measurement. */
export const snapshotRecords = () => safety("snapshots", "readonly", (os) => os.getAll()).catch(() => []);

export { KIND };
export { previewRestore } from "./lib/backup.js";
