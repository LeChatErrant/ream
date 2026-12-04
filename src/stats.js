// =========================================================================
// Reading stats — the tracker and the data behind the stats screens.
//
// While the reader is open, every scroll / tap is "activity". Time between two
// activities counts as reading when the gap is short (IDLE_GAP); a longer gap
// means the phone was put down, so it counts nothing and the next activity
// starts a new session — unless it's the same book within IDLE_GAP of leaving
// (a lock, a glance at a notification): that resumes the session. Words are
// credited as a chapter's progress rises (its share of the chapter's own word
// count), once per chapter, so a jump never counts and neither does "Mark as
// read". Days turn at 4 AM (lib/stats.js readingDay). Everything lands in one
// row per book per reading day in the `stats` store: { id: "day|bookId", day,
// bookId, ms, paceMs (time spent on chapters not yet finished — what the pace
// is measured on, so re-reading doesn't slow it), words, chapters, sessions,
// best (longest session, ms), hours[24], log }. `log` lists the day's
// sessions for checking (developer mode, src/devstats.js): [{ from, to, ms }]
// — first and last moment timed, and the time counted in between (a resumed
// session stays one entry; one running past 4 AM goes on in the next day's
// row). Rows from before Dec 4, 2026 have none.
//
// Reading from Aug 24 to Nov 24, 2026 (before tracking) was backfilled once
// as rows flagged `bf: 1` — generated from progress at a set pace, so they
// never feed the measured pace.
// =========================================================================
import { dbGetAll, dbPutMany } from "./db.js";
import { readableChapters, baseHref } from "./lib/chapters.js";
import { readingDay } from "./lib/stats.js";
import { hasCurrentWordCount } from "./lib/wordcount.js";

const IDLE_GAP = 3 * 60 * 1000; // longer than any screen takes to read
const TAIL_CREDIT = 60 * 1000; // the last screen before leaving, at most
const SESSION_MIN = 60 * 1000; // a session counts once it lasts a minute
const SAVE_DELAY = 20 * 1000;
const LOG_MAX = 200; // sessions logged per row, at most
const DEFAULT_WPM = 250; // until your own pace is measured
const MIN_PACE_MS = 20 * 60 * 1000; // tracked time needed to trust a pace

const rows = new Map(); // id → row
const dirty = new Set();
let saveTimer = 0;
let live = null; // the session being timed: { bookId, start, last, ms, counted, entry, entryRow }
let paused = null; // the session just left, resumable for IDLE_GAP
let fresh = true; // the chapter on screen isn't finished yet (see setChapterFresh)

export async function loadStats() {
  for (const r of (await dbGetAll("stats")) || []) rows.set(r.id, r);
}

// ---- Tracking --------------------------------------------------------------

function rowFor(bookId, day) {
  const id = day + "|" + bookId;
  let r = rows.get(id);
  if (!r) {
    r = { id, day, bookId, ms: 0, paceMs: 0, words: 0, chapters: 0, sessions: 0, best: 0, hours: new Array(24).fill(0) };
    rows.set(id, r);
  }
  dirty.add(id);
  if (!saveTimer) saveTimer = setTimeout(flushStats, SAVE_DELAY);
  return r;
}

function creditTime(ms, now) {
  if (ms <= 0 || !live) return;
  const r = rowFor(live.bookId, readingDay(now));
  r.ms += ms;
  if (fresh) r.paceMs = (r.paceMs ?? 0) + ms;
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
// activity — or, carried over into a new reading day, at this stretch.
function logSession(r, ms, now) {
  let e = live.entryRow === r.id ? live.entry : null;
  if (!e) {
    if (!r.log) r.log = [];
    if (r.log.length >= LOG_MAX) return;
    e = { from: live.entry || live.start == null ? now - ms : live.start, to: now, ms: 0 };
    r.log.push(e);
    live.entry = e;
    live.entryRow = r.id;
  }
  e.to = now;
  e.ms += ms;
}

/** A scroll or tap in the reader: time since the last one was reading. */
export function noteActivity(bookId) {
  if (!bookId || document.hidden) return;
  const now = Date.now();
  if (live && live.bookId === bookId && now - live.last <= IDLE_GAP) creditTime(now - live.last, now);
  else {
    endSession(false);
    // Back on the same book within a few minutes (a lock, a notification):
    // the same sitting — the time away isn't counted, the session goes on.
    live = paused && paused.bookId === bookId && now - paused.last <= IDLE_GAP ? paused : { bookId, start: now, ms: 0, counted: false };
    paused = null;
  }
  live.last = now;
}

/** Leaving the reader (or the app): credit the last screen, pause the session. */
export function endSession(save = true) {
  if (live) {
    const now = Date.now();
    const gap = now - live.last;
    if (gap <= IDLE_GAP) creditTime(Math.min(gap, TAIL_CREDIT), now);
    live.last = now;
    paused = live;
    live = null;
  }
  if (save) flushStats();
}

/** Whether the chapter on screen is still unfinished — only that time measures pace. */
export function setChapterFresh(v) {
  fresh = !!v;
}

/**
 * A chapter's progress rose from `fromPct` to `toPct` (and maybe just became
 * done) by reading: credit its share of the chapter's words. The caller passes
 * 100 as `fromPct` for a chapter already done, so its end is credited once.
 */
export function creditProgress(book, href, fromPct, toPct, becameDone) {
  if (!book || !href) return;
  const from = Math.min(1, (fromPct || 0) / 100);
  const to = becameDone ? 1 : Math.min(1, (toPct || 0) / 100);
  if (to <= from && !becameDone) return;
  const r = rowFor(book.id, readingDay(Date.now()));
  r.words += Math.max(0, to - from) * chapterWordsFor(book, href);
  if (becameDone) r.chapters++;
}
function chapterWordsFor(book, href) {
  const exact = book.chapterWords?.[baseHref(href)];
  if (exact != null) return exact;
  const n = readableChapters(book.chapters || []).length;
  return book.wordCount && n ? book.wordCount / n : 0;
}

/** Write the rows changed since the last save; resolves once they are stored. */
export function flushStats() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const out = [];
  for (const id of dirty) {
    const r = rows.get(id);
    if (r) out.push(r);
  }
  dirty.clear();
  return out.length ? dbPutMany("stats", out).catch(() => {}) : Promise.resolve();
}

// ---- Queries ---------------------------------------------------------------

/**
 * Words per ms from tracked reading (all books, or the given ones), or null.
 * Measured on time spent in unfinished chapters; backfilled rows don't count
 * (their time was made from a pace in the first place).
 */
export function trackedPace(bookIds = null) {
  let w = 0;
  let ms = 0;
  for (const r of rows.values()) {
    if (r.bf || (bookIds && !bookIds.has(r.bookId))) continue;
    const t = r.paceMs ?? r.ms;
    if (r.words > 0 && t > 0) {
      w += r.words;
      ms += t;
    }
  }
  return ms >= MIN_PACE_MS ? w / ms : null;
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
  return { live: copy(live), paused: copy(paused), fresh, unsaved: dirty.size, idleGap: IDLE_GAP, sessionMin: SESSION_MIN };
}

/** Pace to project with: the books' own tracked pace, else yours, else a default. */
export function paceFor(bookIds) {
  return trackedPace(bookIds) || trackedPace() || DEFAULT_WPM / 60000;
}
