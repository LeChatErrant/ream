// =========================================================================
// Reading stats — the tracker and the data behind the stats screens.
//
// While the reader is open, every scroll / tap is "activity". Time between two
// activities counts as reading when the gap is short (IDLE_GAP). After a longer
// one there's no telling when you looked up, so it counts as the one screen you
// were on (SCREEN_CREDIT), as does the last screen before leaving. Coming back
// to the open book restarts the clock at once, not at the first scroll — and
// within IDLE_GAP of leaving (a lock, a glance at a notification) it resumes
// the same session, the time away not counted. Words are
// credited as a chapter's progress rises (its share of the chapter's own word
// count), once per chapter, so a jump never counts and neither does "Mark as
// read". Days turn at 4 AM (lib/stats.js readingDay). Everything lands in one
// row per book per reading day in the `stats` store: { id: "day|bookId", day,
// bookId, ms, paceMs (time spent reading chapters for the first time — what the
// pace is measured on, so re-reading doesn't slow it), words, chapters,
// sessions, best (longest session, ms), hours[24], log, v, finished,
// bookFinished, book }.
//   log — the day's sessions, for checking (developer mode, src/devstats.js):
//     [{ from, to, ms }] — first and last moment timed, and the time counted in
//     between (a resumed session stays one entry; one running past 4 AM goes on
//     in the next day's row). Rows from before Dec 4, 2026 have none. Then,
//     where there's any (from Dec 25, 2026 on): first / last (the chapters it
//     began and ended on), words, reread (ms of it on chapters read before) and
//     rereadWords; and what the time not counted was — pause (on screen, too
//     long without a scroll), out (Ream in the background, `outs` times), left
//     (elsewhere in Ream).
//   finished — chapters whose end was reached: [{ at, ch, href, again }]
//     (again: a re-read); bookFinished — when the whole book was. Kept here
//     rather than with the progress, which "Mark as unread" and deleting wipe.
//   book — { title, series, volume, author }, once the book is deleted.
//   v — 2: paceMs covers each chapter to its end. Before, it stopped where the
//     chapter counts as finished (92 %) while the words were credited whole, so
//     a pace measured on those rows runs fast (trackedPace).
//
// Ream can be open twice (the installed app and a browser tab), each with its
// own copy of these rows: a save adds what this one timed to what's stored
// (lib/stats.js mergeRow), never writes its copy over the other's.
//
// Reading from Aug 24 to Nov 24, 2026 (before tracking) was backfilled once
// as rows flagged `bf: 1` — generated from progress at a set pace, so they
// never feed the measured pace.
// =========================================================================
import { dbGetAll, dbUpdateMany } from "./db.js";
import { readableChapters, baseHref } from "./lib/chapters.js";
import { readingDay, mergeRow } from "./lib/stats.js";
import { hasCurrentWordCount } from "./lib/wordcount.js";

const IDLE_GAP = 3 * 60 * 1000; // longer than any screen takes to read
const SCREEN_CREDIT = 60 * 1000; // the screen you were on when you left or looked up, at most
const SESSION_MIN = 60 * 1000; // a session counts once it lasts a minute
const SAVE_DELAY = 20 * 1000;
const AWAY = ["pause", "out", "outs", "left"]; // a log entry's uncounted time (ms; outs: how many)
const LOG_MAX = 200; // sessions logged per row, at most
const DEFAULT_WPM = 250; // until your own pace is measured
const MIN_PACE_MS = 20 * 60 * 1000; // tracked time needed to trust a pace
const ROW_V = 2;
const MIN_V2_PACE_MS = 3 * 60 * 60 * 1000; // …and to measure it on v2 rows alone

const rows = new Map(); // id → row
const dirty = new Set();
const base = new Map(); // dirty row's id → the row as last read or saved
let saveTimer = 0;
let live = null; // the session being timed: { bookId, start, last, ms, counted, entryFrom, entryRow,
// and what went uncounted since the last time credited: pause, out, outs, left }
let paused = null; // the session just left, resumable for IDLE_GAP
let pausedBy = "left"; // why it was left: "out" (Ream in the background) or "left" (the book closed)
let chapter = null; // the chapter on screen: { href, label, reread }, null until it has landed

export async function loadStats() {
  for (const r of (await dbGetAll("stats")) || []) rows.set(r.id, r);
}

// ---- Tracking --------------------------------------------------------------

function rowFor(bookId, day) {
  const id = day + "|" + bookId;
  let r = rows.get(id);
  if (!r) {
    r = { id, day, bookId, ms: 0, paceMs: 0, words: 0, chapters: 0, sessions: 0, best: 0, hours: new Array(24).fill(0), v: ROW_V };
    rows.set(id, r);
  }
  if (!dirty.has(id)) base.set(id, structuredClone(r));
  dirty.add(id);
  if (!saveTimer) saveTimer = setTimeout(flushStats, SAVE_DELAY);
  return r;
}

// `now`: the moment the time credited ends.
function creditTime(ms, now) {
  if (ms <= 0 || !live) return;
  const r = rowFor(live.bookId, readingDay(now));
  r.ms += ms;
  if (!chapter?.reread) r.paceMs = (r.paceMs ?? 0) + ms;
  r.hours[new Date(now).getHours()] += ms;
  live.ms += ms;
  if (live.ms > (r.best || 0)) r.best = live.ms; // longest session that day
  if (!live.counted && live.ms >= SESSION_MIN) {
    live.counted = true;
    r.sessions++;
  }
  logSession(r, ms, now);
}

// The session's entry in this row's log: started at the session's first
// activity — or, carried over into a new reading day, at `from`. Found by its
// start: a save replaces the row's log (mergeRow). Null once the log is full.
function sessionEntry(r, from) {
  const e = live.entryRow === r.id ? r.log?.find((x) => x.from === live.entryFrom) : null;
  if (e) return e;
  if (!r.log) r.log = [];
  if (r.log.length >= LOG_MAX) return null;
  if (live.entryRow) clearAway(); // it was away before this stretch, not during
  else from = live.start ?? from;
  const made = { from, to: from, ms: 0 };
  r.log.push(made);
  live.entryFrom = from;
  live.entryRow = r.id;
  return made;
}
const add = (o, k, n) => {
  if (n > 0) o[k] = (o[k] || 0) + n;
};
function clearAway() {
  for (const k of AWAY) delete live[k];
}
function logSession(r, ms, now) {
  const e = sessionEntry(r, now - ms);
  if (!e) return;
  e.to = now;
  e.ms += ms;
  for (const k of AWAY) add(e, k, live[k]);
  clearAway();
  if (chapter) {
    e.first ??= chapter.label;
    e.last = chapter.label;
    if (chapter.reread) add(e, "reread", ms);
  }
}

// Credit the time since the last activity: all of it (`most`), or a screen's
// worth when the gap is too long to have been all reading.
function creditGap(now, most = IDLE_GAP) {
  const gap = now - live.last;
  const ms = Math.min(gap, gap > IDLE_GAP ? SCREEN_CREDIT : most);
  creditTime(ms, live.last + ms);
  add(live, "pause", gap - ms);
}

/** A scroll or tap in the reader, or coming back to it: time since the last one was reading. */
export function noteActivity(bookId) {
  if (!bookId || document.hidden) return;
  const now = Date.now();
  if (live && live.bookId === bookId) creditGap(now);
  else {
    endSession("left", false);
    // Back on the same book within a few minutes (a lock, a notification):
    // the same sitting — the time away isn't counted, the session goes on.
    if (paused && paused.bookId === bookId && now - paused.last <= IDLE_GAP) {
      live = paused;
      add(live, pausedBy, now - live.last);
      if (pausedBy === "out") add(live, "outs", 1);
    } else live = { bookId, start: now, ms: 0, counted: false };
    paused = null;
  }
  live.last = now;
}

/** Leaving the reader ("left") or the app ("out"): credit the last screen, pause the session. */
export function endSession(why, save = true) {
  if (live) {
    const now = Date.now();
    creditGap(now, SCREEN_CREDIT);
    live.last = now;
    paused = live;
    pausedBy = why;
    live = null;
  } else if (why === "out") pausedBy = why; // the book was closed already, now the app is too
  if (save) flushStats();
}

/**
 * The chapter on screen, { href, label, reread } — reread: it was already
 * finished when opened, so its time says nothing of your pace. Null: a book is
 * opening, nothing has landed yet.
 */
export function setChapter(c) {
  chapter = c;
}

/**
 * The chapter on screen's progress rose from `fromPct` to `toPct` (and maybe
 * just became done) by reading: credit its share of the chapter's words. The
 * caller passes 100 as `fromPct` for a chapter already done, so its end is
 * credited once. On a re-read (setChapter), it goes to the session alone: a
 * day's words and chapters are those read for the first time.
 */
export function creditProgress(book, href, fromPct, toPct, becameDone) {
  if (!book || !href) return;
  const from = Math.min(1, (fromPct || 0) / 100);
  const to = becameDone ? 1 : Math.min(1, (toPct || 0) / 100);
  if (to <= from && !becameDone) return;
  const now = Date.now();
  const r = rowFor(book.id, readingDay(now));
  const words = Math.max(0, to - from) * chapterWordsFor(book, href);
  const again = !!chapter?.reread;
  const e = live?.bookId === book.id ? sessionEntry(r, now) : null;
  if (e) add(e, again ? "rereadWords" : "words", words);
  if (!again) r.words += words;
  if (!becameDone) return;
  if (!again) r.chapters++;
  (r.finished ||= []).push({ at: now, ch: chapter?.label || href, href, ...(again && { again: 1 }) });
}

/** The book's last chapter was just finished (not "Mark as read"). */
export function noteBookFinished(bookId) {
  const now = Date.now();
  rowFor(bookId, readingDay(now)).bookFinished = now;
}

/**
 * Before books are deleted: put what names them, { title, series, volume,
 * author }, on their rows, which stay. What's missing keeps what was put before.
 */
export function rememberBooks(named) {
  for (const r of [...rows.values()]) {
    const info = named.get(r.bookId);
    if (info) rowFor(r.bookId, r.day).book = { ...r.book, ...info };
  }
  return flushStats();
}

function chapterWordsFor(book, href) {
  const exact = book.chapterWords?.[baseHref(href)];
  if (exact != null) return exact;
  const n = readableChapters(book.chapters || []).length;
  return book.wordCount && n ? book.wordCount / n : 0;
}

/** Add what was timed since the last save to the stored rows; resolves once they are stored. */
export function flushStats() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!dirty.size) return Promise.resolve();
  const was = new Map(); // id → the row as stored before this save
  return dbUpdateMany("stats", [...dirty], (id, stored) => {
    const r = rows.get(id);
    if (!dirty.has(id) || !r) return null; // an earlier save took it along
    const next = mergeRow(stored, r, base.get(id), LOG_MAX);
    was.set(id, stored);
    rows.set(id, next);
    dirty.delete(id);
    base.delete(id);
    return next;
  }).catch(() => {
    // Nothing was written: what these rows add is still to be saved.
    for (const [id, stored] of was) {
      base.set(id, stored);
      dirty.add(id);
    }
  });
}

// ---- Queries ---------------------------------------------------------------

/**
 * Words per ms from tracked reading (all books, or the given ones), or null.
 * Measured on chapters read for the first time — on the v2 rows alone once they
 * hold enough (the older ones run fast, see above); backfilled rows don't count
 * (their time was made from a pace in the first place).
 */
export function trackedPace(bookIds = null) {
  const over = (v2) => {
    let w = 0;
    let ms = 0;
    for (const r of rows.values()) {
      if (r.bf || (v2 && r.v !== ROW_V) || (bookIds && !bookIds.has(r.bookId))) continue;
      const t = r.paceMs ?? r.ms;
      if (r.words > 0 && t > 0) {
        w += r.words;
        ms += t;
      }
    }
    return ms >= (v2 ? MIN_V2_PACE_MS : MIN_PACE_MS) ? w / ms : null;
  };
  return over(true) ?? over(false);
}

/** Every row for the given book ids (null: all). */
export function statRows(bookIds = null) {
  const out = [];
  for (const r of rows.values()) if (!bookIds || bookIds.has(r.bookId)) out.push(r);
  return out;
}

/** Books whose "time left" still waits on a word count. */
export function needsCounting(list) {
  return list.filter((b) => !hasCurrentWordCount(b));
}

export const hasAnyStats = () => rows.size > 0;

/** The tracker as it stands, for developer mode: copies, never the live objects. */
export function trackerState() {
  const copy = (s) => s && { bookId: s.bookId, start: s.start, ms: s.ms, last: s.last, counted: s.counted };
  return { live: copy(live), paused: copy(paused), reread: !!chapter?.reread, unsaved: dirty.size, idleGap: IDLE_GAP, sessionMin: SESSION_MIN };
}

/** Pace to project with: the books' own tracked pace, else yours, else a default. */
export function paceFor(bookIds) {
  return trackedPace(bookIds) || trackedPace() || DEFAULT_WPM / 60000;
}
