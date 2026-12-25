// -------------------------------------------------------------------------
// Reading-stats arithmetic — pure helpers with no DOM or storage, so they can be
// unit-tested: local calendar days (and the 4 AM reading day), streaks, and the
// duration / date wording the stats screens use.
// -------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, "0");

// "2026-11-25" — the LOCAL calendar day of a timestamp. Reading late at night
// belongs to the day you're living in, not to UTC's.
export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
// The READING day a moment belongs to: days turn at 4 AM, not midnight, so a
// session from 23:00 to 01:00 is one evening's reading, not two days'.
export const DAY_START_HOUR = 4;
export function readingDay(ts) {
  return dayKey(ts - DAY_START_HOUR * 3600000);
}
// Local midnight of a day key, as a Date.
export function dayDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(key, n) {
  const d = dayDate(key);
  d.setDate(d.getDate() + n);
  return dayKey(d.getTime());
}
// Whole days from `a` to `b` (b − a); DST-safe since both are local midnights.
export function daysBetween(a, b) {
  return Math.round((dayDate(b) - dayDate(a)) / 86400000);
}
// Monday of the week holding `key`.
export function weekStart(key) {
  const dow = (dayDate(key).getDay() + 6) % 7; // Mon = 0
  return addDays(key, -dow);
}

// "3 h 36", "54 min", "256 h" — hours and minutes, the minutes dropped once
// the hours alone say enough.
export function formatDuration(ms) {
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  if (hrs >= 100) return `${Math.round(ms / 3600000).toLocaleString("en-US")} h`;
  return min ? `${hrs} h ${pad(min)}` : `${hrs} h`;
}
// Exact, to the second, for checking stored values: "1:42:05", "0:04:30".
export function formatExact(ms) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}
// Short form for chart labels: "19 h", "45 m".
export function formatHoursShort(ms) {
  if (ms <= 0) return "";
  const h = ms / 3600000;
  if (h >= 1) return `${Math.round(h)} h`;
  return `${Math.max(1, Math.round(ms / 60000))} m`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const monthShort = (i) => MONTHS[i];
// "Nov 16" — or "Nov 16, 2025" when it's in another year and far enough off
// (about a year) that the month alone could be misread.
export function formatDay(key, today) {
  const d = dayDate(key);
  const s = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  if (!today || d.getFullYear() === dayDate(today).getFullYear()) return s;
  return Math.abs(daysBetween(key, today)) > 300 ? `${s}, ${d.getFullYear()}` : s;
}

// Words still to read from the chapter at `from` through the one at `idx`
// (inclusive), over a reading-order list of chapters [{ words, frac }] (frac:
// share already read).
export function wordsThrough(chapters, idx, from = 0) {
  let w = 0;
  for (let i = from; i <= idx && i < chapters.length; i++)
    w += chapters[i].words * (1 - Math.min(1, chapters[i].frac));
  return w;
}

// ---- Saving a day's row ----------------------------------------------------
const SUMS = ["ms", "paceMs", "words", "chapters", "sessions"];
/**
 * The row to store: what's `stored` now plus what this window timed since it
 * last read or wrote the row (`mine` − `base`). Two windows of the app each
 * hold their own copy of today's row; written whole, the last one to save would
 * erase the other's reading. Logged sessions are told apart by their start;
 * finished chapters are only ever added.
 */
export function mergeRow(stored, mine, base, logMax = Infinity) {
  if (!stored) return structuredClone(mine);
  const out = { ...structuredClone(stored), ...structuredClone(mine) };
  for (const k of SUMS)
    if (mine[k] != null || stored[k] != null) out[k] = (stored[k] || 0) + (mine[k] || 0) - (base?.[k] || 0);
  out.best = Math.max(stored.best || 0, mine.best || 0);
  if (mine.hours || stored.hours)
    out.hours = Array.from(
      { length: 24 },
      (_, i) => (stored.hours?.[i] || 0) + (mine.hours?.[i] || 0) - (base?.hours?.[i] || 0)
    );
  if (mine.log || stored.log) {
    const before = new Map((base?.log || []).map((e) => [e.from, e]));
    const log = new Map((stored.log || []).map((e) => [e.from, { ...e }]));
    for (const e of mine.log || []) {
      if (JSON.stringify(before.get(e.from)) !== JSON.stringify(e)) log.set(e.from, { ...e });
    }
    out.log = [...log.values()].sort((a, b) => a.from - b.from).slice(0, logMax);
  }
  if (mine.finished || stored.finished) {
    const all = [...(stored.finished || []), ...(mine.finished || [])];
    out.finished = [...new Map(all.map((f) => [f.at + f.href, { ...f }])).values()].sort(
      (a, b) => a.at - b.at
    );
  }
  return out;
}

// ---- Averages (stats v2) ---------------------------------------------------
// An average is a RATE: time over every calendar day of a window, days not
// read included. Per week and per month are the same rate in bigger units, so
// a window shorter than a month still says what a month comes to at that rate.
export const DAYS_PER_MONTH = 365.25 / 12;
// The windows an average can be taken over: [key, short label, long label].
export const AVG_WINDOWS = [
  ["4w", "4 wk", "last 4 weeks"],
  ["12w", "12 wk", "last 12 weeks"],
  ["6m", "6 mo", "last 6 months"],
  ["1y", "1 yr", "last year"],
  ["all", "All", "since you started"],
];
// The same date `n` months before `key`, kept inside its month (Aug 31 − 6
// months is Feb 28/29, not Mar 3).
export function addMonths(key, n) {
  const d = dayDate(key);
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  t.setDate(Math.min(d.getDate(), last));
  return dayKey(t.getTime());
}
/**
 * The days an average over window `win` covers, as of reading day `today`
 * with the first day read `first`: whole days only, so it ends yesterday —
 * unless today is the only day there is. A window reaching back past `first`
 * isn't there yet (`full` false) and is clamped to it, which is "all".
 * Returns { from, to, n, full, live } or null with no reading at all.
 */
export function averageWindow(win, first, today) {
  if (!first) return null;
  if (first >= today) return { from: today, to: today, n: 1, full: win === "all", live: true };
  const to = addDays(today, -1);
  let from;
  if (win === "4w") from = addDays(today, -28);
  else if (win === "12w") from = addDays(today, -84);
  else if (win === "6m") from = addMonths(today, -6);
  else if (win === "1y") from = addMonths(today, -12);
  else from = first;
  const full = from >= first;
  if (!full) from = first;
  return { from, to, n: daysBetween(from, to) + 1, full, live: false };
}
