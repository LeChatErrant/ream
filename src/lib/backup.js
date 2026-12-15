// =========================================================================
// Backups — the pure part: what goes in a backup file and how one is laid
// back over a library. src/backup.js does the reading, writing and saving.
//
// A backup is a ZIP (src/lib/zip.js) holding `ream-backup.json` — every
// record of every store, plus what localStorage keeps — and the files those
// records point to: each book as an ordinary .epub / .pdf (named after it, so
// they can be taken out by hand) and each cover. In the JSON a file is a
// marker, { "$ream": "blob", path, type }; a book file left out of a
// "reading data" backup is { "$ream": "omitted", size, type }.
//
// Restoring puts back every record the backup holds — the backup wins over
// what is here — and keeps everything it doesn't hold (books added since,
// their progress); settings and proofreading (kv) come back whole. A book without its file in the backup takes the file of
// the same book here: the same id, or failing that the same file (name and
// size), or the same title, author and format when only one book matches.
// Its records then follow it to that book's id. Books with no file anywhere
// are skipped, with their progress; their reading stats stay (history).
// The same plan restores a safety snapshot, whose books never hold files.
// =========================================================================

export const FORMAT = 1;
export const MANIFEST = "ream-backup.json";
export const KIND = { full: "full", data: "data" };

// localStorage keys never backed up or restored: the reading-position
// mirrors are folded into the database at every launch (src/state.js).
export const isTransientLocal = (k) => String(k).startsWith("pendingpos:");
// localStorage keys that are Ream's own switches (the origin is shared with
// other sites on the same host, whose keys a restore leaves alone).
export const isReamLocal = (k) => String(k).startsWith("ream-");
// kv keys that only mean something on this device (a file handle).
export const isDeviceKv = (k) => k === "proof-export-handle";

const isPlain = (v) => {
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};
const isBlob = (v) => typeof Blob !== "undefined" && v instanceof Blob;

/**
 * Turn stored values into JSON, each Blob replaced by a marker. `addFile(blob)`
 * names the file that will hold it (and keeps it); values that can't be kept
 * (functions, file handles) are dropped.
 */
export function encode(value, addFile) {
  const walk = (v) => {
    if (v === undefined || typeof v === "function" || typeof v === "symbol") return undefined;
    if (v === null || typeof v !== "object") {
      if (typeof v === "bigint") return { $ream: "bigint", v: String(v) };
      if (typeof v === "number" && !Number.isFinite(v)) return { $ream: "number", v: String(v) };
      return v;
    }
    if (isBlob(v)) return { $ream: "blob", path: addFile(v), type: v.type || "" };
    if (v instanceof ArrayBuffer) return { $ream: "buffer", path: addFile(new Blob([v])) };
    if (ArrayBuffer.isView(v))
      return {
        $ream: "view",
        kind: v.constructor.name,
        path: addFile(new Blob([v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)])),
      };
    if (v instanceof Date) return { $ream: "date", v: v.toISOString() };
    if (v instanceof Map) return { $ream: "map", v: [...v].map(([k, x]) => [walk(k), walk(x)]) };
    if (v instanceof Set) return { $ream: "set", v: [...v].map(walk) };
    if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : (walk(x) ?? null)));
    if (!isPlain(v)) return undefined;
    const out = {};
    for (const k of Object.keys(v)) {
      const x = walk(v[k]);
      if (x !== undefined) out[k] = x;
    }
    return out;
  };
  return walk(value);
}

/**
 * Every file an encoded value refers to: path → { how, type }, `how` being
 * "blob" (handed to decode as a Blob of that type) or "buffer" (read into an
 * ArrayBuffer first).
 */
export function filePaths(value, out = new Map()) {
  if (Array.isArray(value)) value.forEach((x) => filePaths(x, out));
  else if (value && typeof value === "object") {
    if (typeof value.$ream === "string" && typeof value.path === "string")
      out.set(value.path, { how: value.$ream === "blob" ? "blob" : "buffer", type: value.type || "" });
    for (const k of Object.keys(value)) filePaths(value[k], out);
  }
  return out;
}

/**
 * The stored values back from JSON. `files` maps each path to its Blob (or
 * to an ArrayBuffer for "buffer" / "view" markers). An omitted book file stays
 * its marker ({ $ream: "omitted", size, type }) for planRestore to replace.
 */
export function decode(value, files) {
  const get = (path) => {
    if (!files.has(path)) throw new Error(`The backup is missing “${path}”.`);
    return files.get(path);
  };
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    switch (v.$ream) {
      case "blob":
        return get(v.path);
      case "buffer":
        return get(v.path);
      case "view": {
        const C = globalThis[v.kind];
        const buf = get(v.path);
        return typeof C === "function" && C.BYTES_PER_ELEMENT ? new C(buf) : new Uint8Array(buf);
      }
      case "date":
        return new Date(v.v);
      case "bigint":
        return BigInt(v.v);
      case "number":
        return Number(v.v);
      case "map":
        return new Map(v.v.map(([k, x]) => [walk(k), walk(x)]));
      case "set":
        return new Set(v.v.map(walk));
      case "omitted":
        return { ...v }; // kept as a marker: planRestore reads its size, then swaps in a file
    }
    const out = {};
    for (const k of Object.keys(v)) out[k] = walk(v[k]);
    return out;
  };
  return walk(value);
}

// File names inside the archive: readable, safe on every system, unique.
export function safeName(s, max = 80) {
  const clean = String(s || "")
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex -- control characters are exactly what goes
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "");
  return (clean || "Untitled").slice(0, max).trim();
}
const isPdf = (b) => b?.format === "pdf" || b?.fileBlob?.type === "application/pdf";
export const bookExt = (b) => (isPdf(b) ? "pdf" : "epub");
const coverExt = (blob) =>
  ({ "image/png": "png", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" })[blob?.type] ||
  "jpg";

/**
 * What a backup holds, laid out as files. `db` is every store's records
 * ({ books, series, progress, stats, kv: [[k, v]…] }) and `local` the
 * localStorage pairs. A "data" backup leaves out the book files and covers.
 * @returns {{ manifest: object, files: Array<{name: string, data: Blob}> }}
 */
export function buildBackup({ db, local = [], kind = KIND.full, version = "", now = new Date() }) {
  const files = [];
  const used = new Set();
  const named = new Map(); // a Blob met twice is stored once
  const addFile = (blob, base) => {
    if (named.has(blob)) return named.get(blob);
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = base.replace(/(\.[^./]+)?$/, ` (${i})$1`);
    used.add(name.toLowerCase());
    files.push({ name, data: blob });
    named.set(blob, name);
    return name;
  };
  const otherFile = (blob) => addFile(blob, `files/${files.length + 1}.bin`);

  const books = (db.books || []).map((b) => {
    const { fileBlob, coverBlob, ...rest } = b;
    const out = encode(rest, otherFile);
    const label = safeName([b.title, b.author].filter(Boolean).join(" - ") || b.fileName);
    // Not a file (null, absent): kept as it was.
    if (!isBlob(fileBlob) && fileBlob !== undefined) out.fileBlob = encode(fileBlob, otherFile) ?? null;
    if (!isBlob(coverBlob) && coverBlob !== undefined) out.coverBlob = encode(coverBlob, otherFile) ?? null;
    if (isBlob(fileBlob)) {
      out.fileBlob =
        kind === KIND.full
          ? {
              $ream: "blob",
              path: addFile(fileBlob, `books/${label}.${bookExt(b)}`),
              type: fileBlob.type || "",
              size: fileBlob.size,
            }
          : { $ream: "omitted", size: fileBlob.size, type: fileBlob.type || "" };
    }
    if (isBlob(coverBlob)) {
      out.coverBlob =
        kind === KIND.full
          ? {
              $ream: "blob",
              path: addFile(coverBlob, `covers/${label}.${coverExt(coverBlob)}`),
              type: coverBlob.type || "",
              size: coverBlob.size,
            }
          : { $ream: "omitted", size: coverBlob.size, type: coverBlob.type || "" };
    }
    return out;
  });
  const kv = [];
  for (const [k, v] of db.kv || []) {
    if (isDeviceKv(k)) continue;
    const x = encode(v, otherFile);
    if (x !== undefined) kv.push([k, x]);
  }
  const stats = db.stats || [];
  const manifest = {
    app: "Ream",
    format: FORMAT,
    kind,
    version,
    createdAt: now.toISOString(),
    summary: {
      books: books.length,
      series: (db.series || []).length,
      progress: (db.progress || []).length,
      days: new Set(stats.map((r) => String(r.id ?? "").split("|")[0])).size,
    },
    db: {
      books,
      series: encode(db.series || [], otherFile),
      progress: encode(db.progress || [], otherFile),
      stats: encode(stats, otherFile),
      kv,
    },
    local: local.filter(([k]) => !isTransientLocal(k)).map(([k, v]) => [String(k), String(v ?? "")]),
  };
  return {
    manifest,
    files: [
      { name: MANIFEST, data: new Blob([JSON.stringify(manifest)], { type: "application/json" }) },
      ...files,
    ],
  };
}

/** Check a parsed manifest is a backup this version can restore; throws a readable error. */
export function checkManifest(m) {
  if (!m || m.app !== "Ream" || !m.db || typeof m.format !== "number")
    throw new Error("This isn’t a Ream backup.");
  if (m.format > FORMAT)
    throw new Error("This backup was made by a newer Ream. Update Ream, then restore it.");
  return m;
}

const norm = (s) =>
  String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * The book here that a backup book without its file is, or null: the same id,
 * else the same file (name and size), else the only book with the same title,
 * author and format. `taken` holds the ids already matched.
 */
export function matchBook(b, here, taken = new Set()) {
  const free = here.filter((x) => isBlob(x.fileBlob) && !taken.has(x.id));
  const same = free.find((x) => x.id === b.id);
  if (same) return same;
  const size = b.fileBlob?.size;
  if (b.fileName && size != null) {
    const byFile = free.filter((x) => x.fileName === b.fileName && x.fileBlob.size === size);
    if (byFile.length === 1) return byFile[0];
  }
  const byMeta = free.filter(
    (x) => norm(x.title) === norm(b.title) && norm(x.author) === norm(b.author) && isPdf(x) === isPdf(b)
  );
  return byMeta.length === 1 ? byMeta[0] : null;
}

// Replace book ids throughout a value: strings that are an old id, or end in
// "|<old id>" (stats rows: "day|bookId"), and object keys likewise.
export function remapIds(value, ids) {
  if (!ids.size) return value;
  const str = (s) => {
    if (ids.has(s)) return ids.get(s);
    const bar = s.lastIndexOf("|");
    if (bar >= 0 && ids.has(s.slice(bar + 1))) return s.slice(0, bar + 1) + ids.get(s.slice(bar + 1));
    return s;
  };
  const walk = (v) => {
    if (typeof v === "string") return str(v);
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object" || isBlob(v) || !isPlain(v)) return v;
    const out = {};
    for (const k of Object.keys(v)) out[str(k)] = walk(v[k]);
    return out;
  };
  return walk(value);
}

/**
 * How to lay a backup (or snapshot) over the library here.
 * @param {{ books, series, progress, stats, kv }} backup decoded records
 * @param {Array} here the books here, with their files
 * @param {{ writeBooks?: boolean }} opts writeBooks false: the backup's books
 *   are only matched to the ones here (to carry their progress over), never
 *   written — a restore that leaves the books out
 * @returns {{ books, series, progress, stats, kv, skipped: string[], matched: number }}
 *   the records to write (books with their files) and the titles of the books
 *   skipped for want of a file.
 */
export function planRestore(backup, here, { writeBooks = true } = {}) {
  const ids = new Map(); // backup id → id here, where they differ
  const dropped = new Set();
  const skipped = [];
  const taken = new Set();
  const books = [];
  let matched = 0;
  // Books bringing their own file first, so a file-less one can't claim a
  // book here that the backup itself restores.
  const withFile = (backup.books || []).filter((b) => isBlob(b.fileBlob));
  for (const b of withFile) taken.add(b.id);
  for (const b of withFile) books.push(b);
  for (const b of backup.books || []) {
    if (isBlob(b.fileBlob)) continue;
    const mine = matchBook(b, here, taken);
    if (!mine) {
      dropped.add(b.id);
      skipped.push(b.title || b.fileName || "Untitled");
      continue;
    }
    taken.add(mine.id);
    if (mine.id !== b.id) ids.set(b.id, mine.id);
    else matched++;
    books.push({
      ...b,
      id: mine.id,
      fileBlob: mine.fileBlob,
      coverBlob: isBlob(b.coverBlob) ? b.coverBlob : (mine.coverBlob ?? null),
    });
  }
  matched += ids.size;
  const fix = (v) => remapIds(v, ids);
  return {
    books: !writeBooks
      ? []
      : books.map((b) => ({
          ...fix({ ...b, fileBlob: null, coverBlob: null }),
          fileBlob: b.fileBlob,
          coverBlob: b.coverBlob,
        })),
    series: fix(backup.series || []),
    progress: fix((backup.progress || []).filter((p) => !dropped.has(p.bookId))),
    stats: fix(backup.stats || []),
    kv: (backup.kv || []).filter(([k]) => !isDeviceKv(k)).map(([k, v]) => [k, fix(v)]),
    skipped,
    matched,
  };
}

/**
 * Make series and books agree after a restore: a series lists only the books
 * that name it, in its own order then any others; a book naming a series that
 * isn't there leaves it; a series left empty goes.
 * @returns {{ books: Array, series: Array, removeSeries: string[] }} the
 *   records to rewrite and the series ids to delete.
 */
export function reconcileSeries(books, series) {
  const byId = new Map(series.map((s) => [s.id, s]));
  const members = new Map(series.map((s) => [s.id, []]));
  const fixBooks = [];
  for (const b of books) {
    if (b.seriesId != null && !byId.has(b.seriesId)) {
      fixBooks.push({ ...b, seriesId: null });
      continue;
    }
    if (b.seriesId != null) members.get(b.seriesId).push(b.id);
  }
  const fixSeries = [];
  const removeSeries = [];
  for (const s of series) {
    const ids = members.get(s.id);
    if (!ids.length) {
      removeSeries.push(s.id);
      continue;
    }
    const inOrder = (s.bookIds || []).filter((id) => ids.includes(id));
    const next = [...new Set([...inOrder, ...ids])];
    const was = s.bookIds || [];
    if (next.length !== was.length || next.some((id, i) => id !== was[i]))
      fixSeries.push({ ...s, bookIds: next });
  }
  return { books: fixBooks, series: fixSeries, removeSeries };
}

/** The file name a backup is saved under: "Ream backup 2026-12-01.zip" (or "Ream reading data …"). */
export function backupFileName(kind, now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  return `${kind === KIND.data ? "Ream reading data" : "Ream backup"} ${day}.zip`;
}

/** Days between two times, rounded down. */
export const daysSince = (at, now = Date.now()) => Math.max(0, Math.floor((now - at) / 86400000));

/** The Library reminds at most this often: so long since the last backup (or since the first book came in). */
export const REMIND_AFTER_DAYS = 14;

/** Chapters marked read, over every book's progress record. */
export const doneChapters = (progress = []) =>
  progress.reduce((n, p) => n + Object.values(p?.chapters || {}).filter((c) => c?.done).length, 0);

/**
 * The books whose file isn't in any full backup: none was made, or they
 * weren't in the last one (its book ids; a record from before those were
 * kept goes by when the book was added).
 */
export function uncoveredBooks(books = [], lastFull = null) {
  const own = books.filter((b) => isBlob(b.fileBlob) || b.fileSize != null);
  if (!lastFull) return own;
  if (Array.isArray(lastFull.ids)) {
    const ids = new Set(lastFull.ids);
    return own.filter((b) => !ids.has(b.id));
  }
  return own.filter((b) => (b.addedAt || 0) > lastFull.at);
}

/**
 * Where backups stand, and whether to remind. `last`: { full?, data? }, each
 * { at, bytes, ids?, done? } (done: chapters read when it was made).
 * The reminder comes every REMIND_AFTER_DAYS, no sooner — a book just imported
 * is one its owner still has, so it's no reason on its own. reason: "never"
 * (no backup yet, and the oldest book came in that long ago), "time" (the last
 * backup is that old and something changed since: reading, or a book not in
 * it) — or null. `uncovered` and `chapters` describe where things stand, for
 * the Backup card; they don't make a backup due.
 * @returns {{ due: boolean, reason: string|null, at: number|null, uncovered: Array, chapters: number|null, touched: number }}
 */
export function backupStatus({ last = {}, books = [], progress = [], now = Date.now() } = {}) {
  const newest = [last.full, last.data].filter(Boolean).sort((x, y) => y.at - x.at)[0] || null;
  const at = newest?.at || null;
  const uncovered = at ? uncoveredBooks(books, last.full) : [];
  const chapters = newest?.done != null ? Math.max(0, doneChapters(progress) - newest.done) : null;
  const touched = at ? progress.filter((p) => (p?.updatedAt || 0) > at).length : 0;
  const since = at ?? Math.min(...books.map((b) => b.addedAt || now));
  let reason = null;
  if (!books.length || daysSince(since, now) < REMIND_AFTER_DAYS) reason = null;
  else if (!at) reason = "never";
  else if (chapters || touched || uncovered.length) reason = "time";
  return { due: !!reason, reason, at, uncovered, chapters, touched };
}

/** "today", "yesterday", "3 days ago", "5 weeks ago", "3 months ago". */
export function agoLabel(at, now = Date.now()) {
  const d = daysSince(at, now);
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`;
  return `${Math.floor(d / 30)} months ago`;
}

/**
 * Which safety snapshots to keep (by id), newest first: the KEEP_RECENT most
 * recent, plus the newest one older than each of a day, a week and a month —
 * so a problem noticed days after a run of quick updates still has a copy
 * from before it.
 */
export const KEEP_RECENT = 3;
const KEEP_AGES = [1, 7, 30].map((d) => d * 86400000);
export function snapshotsToKeep(list, now = Date.now()) {
  const newest = [...list].sort((a, b) => b.at - a.at);
  const keep = new Set(newest.slice(0, KEEP_RECENT).map((s) => s.id));
  for (const age of KEEP_AGES) {
    const old = newest.find((s) => now - s.at >= age);
    if (old) keep.add(old.id);
  }
  return newest.filter((s) => keep.has(s.id)).map((s) => s.id);
}

/** A copy of a value with every file (Blob, buffer) replaced by null — for snapshots, which hold no files. */
export function withoutFiles(value) {
  const walk = (v) => {
    if (!v || typeof v !== "object") return v;
    if (isBlob(v) || v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return null;
    if (Array.isArray(v)) return v.map(walk);
    if (!isPlain(v)) return v;
    const out = {};
    for (const k of Object.keys(v)) out[k] = walk(v[k]);
    return out;
  };
  return walk(value);
}

// ---- Choosing what a restore brings back ------------------------------------
/** Proofreading's own kv keys and localStorage switches; the rest is settings. */
export const isProofKv = (k) => String(k).startsWith("proof-");
export const isProofLocal = (k) => String(k).startsWith("ream-proof");
const bookOfStat = (id) => {
  const s = String(id ?? "");
  const bar = s.lastIndexOf("|");
  return bar >= 0 ? s.slice(bar + 1) : null;
};
const fileIn = (v) => v?.$ream === "blob";

/**
 * What a backup (its manifest) would bring back here, for the restore sheet:
 * each book — whether its file is in the backup, or a book here can stand in
 * for it (a reading-data backup) — and what else it holds.
 */
export function previewRestore(manifest, here = []) {
  const db = manifest?.db || {};
  const taken = new Set();
  const books = (db.books || []).map((b) => {
    const file = fileIn(b.fileBlob);
    const mine = file ? null : matchBook(b, here, taken);
    if (mine) taken.add(mine.id);
    return {
      id: b.id,
      title: b.title || b.fileName || "Untitled",
      author: b.author || "",
      pdf: isPdf(b),
      file,
      here: !!mine || here.some((x) => x.id === b.id),
      ok: file || !!mine,
    };
  });
  const kv = db.kv || [];
  const local = manifest?.local || [];
  return {
    books,
    progress: (db.progress || []).length,
    days: new Set((db.stats || []).map((r) => String(r.id ?? "").split("|")[0])).size,
    // Always: a setting the backup doesn't hold was at its default there.
    settings: true,
    proof: kv.some(([k]) => isProofKv(k)) || local.some(([k]) => isProofLocal(k)),
  };
}

/**
 * A backup's records narrowed to what was chosen. `choice`: { books,
 * progress, stats, settings, proof } (each on or off) and `only` (the backup
 * book ids to bring back; others bring nothing — not their progress, not
 * their stats). Books off: the books chosen aren't written, only matched to
 * the ones here so their progress and stats can come back. Settings or
 * proofreading off: theirs here is left alone (`scope` says which kv and
 * localStorage keys the restore may replace or remove).
 */
export function chooseFrom(db, local = [], choice = {}) {
  const c = { books: true, progress: true, stats: true, settings: true, proof: true, ...choice };
  const all = db.books || [];
  const keep = c.only ? all.filter((b) => c.only.has(b.id)) : all;
  const ids = new Set(keep.map((b) => b.id));
  const omit = (v) => (fileIn(v) ? { $ream: "omitted", size: v.size ?? null, type: v.type || "" } : v);
  const kvOn = (k) => (isProofKv(k) ? c.proof : c.settings);
  const localOn = (k) => (isProofLocal(k) ? c.proof : c.settings);
  return {
    db: {
      books: c.books
        ? keep
        : keep.map((b) => ({ ...b, fileBlob: omit(b.fileBlob), coverBlob: omit(b.coverBlob) })),
      series: c.books ? db.series || [] : [],
      progress: c.progress ? (db.progress || []).filter((p) => ids.has(p.bookId)) : [],
      stats: c.stats
        ? (db.stats || []).filter((r) => {
            const b = bookOfStat(r.id);
            return b == null || ids.has(b);
          })
        : [],
      kv: (db.kv || []).filter(([k]) => kvOn(k)),
    },
    local: local.filter(([k]) => localOn(k)),
    scope: { kv: kvOn, local: localOn },
    writeBooks: c.books,
  };
}
