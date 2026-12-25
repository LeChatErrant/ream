// -------------------------------------------------------------------------
// In-memory app state, hydrated from IndexedDB on startup, plus the persistence
// helpers that keep it and the database in step. This is the single source of
// truth for the library data; UI modules read the exported bindings and mutate
// through the functions here.
// -------------------------------------------------------------------------
import { dbGetAll, dbPut, dbDelete, kvGet, kvSet } from "./db.js";
import { isFrontMatter, baseHref, CHAPTER_DONE_PCT } from "./lib/chapters.js";
import { coverUrls } from "./dom.js";
import { cleanAuthor } from "./lib/text.js";
import { rememberBooks } from "./stats.js";

// Exported as `let`/`const` so importers get live bindings — a reassignment of
// `books`/`series`/`ui` here (below) is seen everywhere. Reassignment must stay
// inside this module; external code mutates via the functions and setters here.
export let books = []; // { id, title, author, coverBlob, chapters[], spineCount, fileBlob, seriesId, volumeIndex, addedAt }
export let series = []; // { id, name, author, bookIds[] }
export const progressMap = {}; // bookId -> { bookId, cfi, chapterIndex, chapterLabel, finished, updatedAt }
export let ui = { sort: "recent", dismissedKeys: [], lastReadBookId: null };

// Reassignment escape hatches for the (few) callers outside this module that
// need to replace the collections wholesale, e.g. dev-seed clearing.
export const setBooks = (next) => { books = next; };
export const setSeries = (next) => { series = next; };

export const bookById = (id) => books.find((b) => b.id === id) || null;
export const seriesById = (id) => series.find((s) => s.id === id) || null;
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id" + Math.random().toString(36).slice(2) + Date.now());

export async function loadState() {
  const [bookRows, seriesRows, progRows, savedUi] = await Promise.all([
    dbGetAll("books"),
    dbGetAll("series"),
    dbGetAll("progress"),
    kvGet("ui"),
  ]);
  books = bookRows || [];
  series = seriesRows || [];
  for (const p of progRows || []) progressMap[p.bookId] = p;
  reconcilePendingProgress();
  if (savedUi) ui = { ...ui, ...savedUi };
  await migrateProgressRecords();
  await cleanStoredAuthors();
}

// Books imported before cleanAuthor learned to drop a label ("Author: …") keep
// it in storage; tidy them once at launch so they show and match like the rest.
async function cleanStoredAuthors() {
  const fix = (rec, store) => {
    const clean = cleanAuthor(rec.author);
    if (rec.author && clean !== rec.author) {
      rec.author = clean;
      return dbPut(store, rec);
    }
  };
  await Promise.all([...books.map((b) => fix(b, "books")), ...series.map((s) => fix(s, "series"))]);
}
export const saveUi = () => kvSet("ui", ui);
export async function putProgress(p) {
  progressMap[p.bookId] = p;
  await dbPut("progress", p);
}

// Crash-durability for the reading position. IndexedDB writes are async, so a
// position saved the instant the app is backgrounded (screen lock / app-switch)
// can be dropped if the OS suspends or kills the page before the transaction
// commits — you then resume from an earlier, already-committed scroll save.
// localStorage.setItem is synchronous and commits before the event handler
// returns, so on backgrounding we mirror the freshest record there too;
// reconcilePendingProgress folds any mirror newer than the DB back in at launch.
const PENDING_POS_PREFIX = "pendingpos:";
export function stashPendingProgress(p) {
  try {
    localStorage.setItem(PENDING_POS_PREFIX + p.bookId, JSON.stringify(p));
  } catch (_) {
    // localStorage disabled (private mode) or over quota — the async IndexedDB
    // write stays the primary path, so there is nothing to fall back to here.
  }
}
function reconcilePendingProgress() {
  let keys;
  try {
    keys = Object.keys(localStorage).filter((k) => k.startsWith(PENDING_POS_PREFIX));
  } catch (_) {
    return;
  }
  for (const k of keys) {
    let p = null;
    try {
      p = JSON.parse(localStorage.getItem(k));
    } catch (_) {
      /* corrupt entry — drop it below */
    }
    // Apply only when the stash is genuinely newer than what the DB restored,
    // so a stale mirror can never rewind a position the DB already advanced.
    if (p && p.bookId && (p.updatedAt || 0) > (progressMap[p.bookId]?.updatedAt || 0)) {
      progressMap[p.bookId] = p;
      dbPut("progress", p); // foreground write at launch — reliably commits
    }
    try {
      localStorage.removeItem(k);
    } catch (_) {}
  }
}

// Drop any background-flush mirror for a book, so it can't resurrect a record
// we just rewrote or removed at the next launch (see reconcilePendingProgress).
function dropPendingProgress(bookId) {
  try {
    localStorage.removeItem(PENDING_POS_PREFIX + bookId);
  } catch (_) {}
}

// Mark a whole book read without scrolling through it (e.g. one imported after
// reading it elsewhere): every readable chapter becomes done and the book
// finished. Any existing per-chapter positions and the book-level resume spot
// are kept, so "Read again" still lands where you were; a book never opened
// here has none and starts again from chapter 1.
export async function markBookRead(book) {
  const prev = progressMap[book.id];
  const chapters = { ...(prev?.chapters || {}) };
  for (const e of book.chapters || []) {
    const key = baseHref(e.href);
    if (!key || isFrontMatter(e.label)) continue;
    chapters[key] = { ...chapters[key], pct: 100, cfi: chapters[key]?.cfi || null, done: true };
  }
  dropPendingProgress(book.id);
  const now = Date.now();
  await putProgress({
    cfi: null,
    chapterIndex: 0,
    chapterLabel: "",
    ...prev,
    bookId: book.id,
    chapters,
    finished: true,
    // The kept spot isn't a re-read (isRereading, reading.js) until you read
    // again; the reader's next save rebuilds the record without this stamp.
    finishedAt: now,
    updatedAt: now,
  });
}

// Forget all reading progress for a book — back to "not started".
export async function clearProgress(bookId) {
  delete progressMap[bookId];
  dropPendingProgress(bookId);
  await dbDelete("progress", bookId);
}

// One-time upgrade for progress written before per-chapter tracking: synthesize
// a `chapters` map from the old furthest-opened index + within-chapter %.
// Chapters before the furthest become read; the furthest one becomes in
// progress. The upgraded record is persisted, so this runs once per book.
export async function migrateProgressRecords() {
  for (const b of books) {
    const p = progressMap[b.id];
    if (!p || p.chapters) continue;
    const chs = b.chapters || [];
    const M = p.maxChapterIndex ?? p.chapterIndex ?? -1;
    const map = {};
    for (let i = 0; i < chs.length; i++) {
      if (isFrontMatter(chs[i].label)) continue;
      const key = baseHref(chs[i].href);
      if (!key) continue;
      if (p.finished || i < M) map[key] = { pct: 100, cfi: null, done: true };
      else if (i === M) {
        const pct = p.chapterPercent ?? 0;
        map[key] = { pct, cfi: p.cfi || null, done: pct >= CHAPTER_DONE_PCT };
      }
    }
    await putProgress({
      bookId: b.id,
      cfi: p.cfi || null,
      chapterIndex: p.chapterIndex ?? Math.max(0, M),
      chapterLabel: p.chapterLabel || "",
      chapters: map,
      finished: !!p.finished,
      updatedAt: p.updatedAt || Date.now(),
    });
  }
}

// Take a book out of its series. A series that drops below two volumes is
// dissolved back into standalone books. Doesn't save the book itself.
async function leaveSeries(b) {
  const s = b.seriesId ? seriesById(b.seriesId) : null;
  b.seriesId = null;
  if (!s) return;
  s.bookIds = s.bookIds.filter((x) => x !== b.id);
  if (s.bookIds.length < 2) {
    for (const rid of s.bookIds) {
      const rb = bookById(rid);
      if (rb) {
        rb.seriesId = null;
        await dbPut("books", rb);
      }
    }
    series = series.filter((x) => x.id !== s.id);
    await dbDelete("series", s.id);
  } else {
    await dbPut("series", s);
  }
}

// A series volume back on the shelf as a standalone book — its file and your
// place in it stay. Pure data operation — the caller re-renders.
export async function removeFromSeries(id) {
  const b = bookById(id);
  if (!b?.seriesId) return;
  await leaveSeries(b);
  await dbPut("books", b);
}

// What names these books, kept on their reading stats, which outlive them.
// Deleting several at once, call it for all of them first: a series is dissolved
// — its name gone — before its last volume is deleted.
export function nameInStats(list) {
  const named = new Map();
  for (const b of list) {
    const s = b.seriesId ? seriesById(b.seriesId) : null;
    const info = { title: b.overrides?.title?.trim() || b.title, author: b.overrides?.author?.trim() || b.author };
    if (s) info.series = s.name;
    if (b.volumeIndex || s) info.volume = b.volumeIndex || s.bookIds.indexOf(b.id) + 1;
    named.set(b.id, info);
  }
  return rememberBooks(named);
}

// Delete a book everywhere: the stored epub, its reading position and its cached
// cover URL all go; its reading stats stay, under its name. A series that drops below two volumes is dissolved back into
// standalone books. Pure data operation — the caller re-renders.
export async function deleteBook(id) {
  const b = bookById(id);
  if (!b) return;

  await nameInStats([b]);
  await leaveSeries(b);

  books = books.filter((x) => x.id !== id);
  await clearProgress(id);
  if (coverUrls.has(id)) {
    URL.revokeObjectURL(coverUrls.get(id));
    coverUrls.delete(id);
  }
  if (ui.lastReadBookId === id) {
    ui.lastReadBookId = null;
    await saveUi();
  }
  await dbDelete("books", id);
}
