// =========================================================================
// STATS screen, second version — picked in Settings → General (ui.stats
// "v2", src/lib/features.js). Same data, same ways in, same shell (the bar,
// word counting: statsview.js renderStats) as the first; it is organised
// around two questions instead of one number set against "your usual":
//
//   1. How much did I read — today, this week, this month, this year (‹ › for
//      the ones before). Calendar periods, and the books read in them.
//   2. How much do I read on average — a day, a week, a month — over a window
//      you pick (4 weeks … all). A RATE over every calendar day, days not read
//      included, ending yesterday so a half-read day never drags it down.
//      Per week and per month are that same rate in bigger units, so they can
//      be given from the first full day on: a short history only means the
//      longer windows aren't there yet (lib/stats.js averageWindow).
//
// The two are kept apart on purpose: how much you read is never set against
// your average (no dashed line, no "more / less than usual"). They are
// different facts, and a comparison reads as a target. Changing the average's
// window redraws its own panel and nothing else.
// =========================================================================
import { h, svg, ICON } from "./dom.js";
import { formatCompactNumber } from "./lib/format.js";
import {
  DAY_START_HOUR,
  addDays,
  daysBetween,
  formatDay,
  formatDuration,
  averageWindow,
  AVG_WINDOWS,
  DAYS_PER_MONTH,
} from "./lib/stats.js";
import { statRows, trackedPace, paceFor } from "./stats.js";
import { showActionSheet } from "./sheets.js";
import { wordsRead, bookPercent, seriesVolumes, volumeNumber, displayTitle } from "./reading.js";
import { stripVolume } from "./lib/text.js";
import * as v1 from "./statsview.js";

const PERIODS = [
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
  ["year", "Year"],
];
const SHELF_MAX = 5; // books listed under a period
let period = "week"; // question 1's Day / Week / Month / Year
let offset = 0; // which one: 0 the current, −1 the one before, …
let win = "12w"; // question 2's window, kept while the app is open
let listOpen = null; // the scope whose Books / Volumes list is shown in full

/** Opening the screen afresh (not a redraw) starts on this week. */
export function resetStats2() {
  period = "week";
  offset = 0;
}
/** The tab and period on screen, to carry or come back to (statsview.js narrowTo). */
export const getStats2 = () => ({ period, offset });
export function setStats2(v) {
  ({ period, offset } = v);
}

// ---- Question 2: the average ---------------------------------------------------

// The average over the chosen window — or, while the history is too short for
// it, over everything there is ("all"): { key, from, to, n, live, ms, perDay, read }.
// With `span` ({ first, last }: a finished book's reading days), over that span.
function averageOf(days, first, day, span) {
  let w = averageWindow(win, first, day);
  let key = win;
  if (span) {
    key = "span";
    w = { from: span.first, to: span.last, n: daysBetween(span.first, span.last) + 1, full: true, live: false };
  } else if (!w.full && win !== "all") {
    key = "all";
    w = averageWindow("all", first, day);
  }
  const { ms, est } = v1.sumRange(days, w.from, w.to);
  return { ...w, key, ms, est, perDay: ms / w.n, read: v1.daysRead(days, w.from, w.to) };
}

// A rounded duration, for figures that are only ever approximate (an average
// week or month): to 5 min under an hour, the half hour under 10 h, else the hour.
function approx(ms) {
  const min = ms / 60000;
  const step = min < 60 ? 5 : min < 600 ? 30 : 60;
  return formatDuration(Math.max(step, Math.round(min / step) * step) * 60000);
}

// The window, as a quiet "Last 12 weeks ▾" in the section's head that opens the
// app's own picker (a bottom sheet on a phone, a popover on a wide screen),
// listing the windows your history is long enough for. Picking one redraws
// this panel only — nothing else on the screen depends on it.
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function windowPicker(avg, first, day, onPick) {
  const long = AVG_WINDOWS.find(([k]) => k === avg.key)[2];
  const open = (anchor) =>
    showActionSheet(
      AVG_WINDOWS.filter(([key]) => key === "all" || averageWindow(key, first, day).full).map(([key, , name]) => ({
        label: capital(name),
        checked: key === avg.key,
        onClick: () => {
          win = key;
          onPick();
        },
      })),
      { anchor, title: "Average over" }
    );
  return h(
    "button",
    { class: "sort-btn st-winbtn", "aria-haspopup": "dialog", "aria-label": `Average over the ${long}`, onclick: (e) => open(e.currentTarget) },
    capital(long),
    svg('<svg viewBox="0 0 24 24" width="13" height="13" style="margin-left:2px"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>')
  );
}

// "How do I usually read": a day's reading over the window, every calendar day
// counted (days not read pull it down); the same in a week and a month,
// rounded; how often you read, and how long you read on the days you do.
//
// A finished book (series) has no window to pick: its average is over the
// days from its first to its last — while you were reading it — not one that
// keeps falling every day after the end.
function averagePanel(days, first, day, span = null) {
  const avg = averageOf(days, first, day, span);
  const redraw = () => node.replaceWith(averagePanel(days, first, day, span));
  const body = [h("div", { class: "st-avg__v" }, v1.timeOf(avg.perDay, avg.est), h("span", { class: "st-avg__unit" }, " a day"))];
  if (avg.live) {
    body.push(h("p", { class: "st-note" }, "Today so far. From tomorrow on, it counts whole days, read or not."));
  } else {
    if (avg.ms) body.push(h("div", { class: "st-avg__sub" }, `About ${approx(avg.perDay * 7)} a week · ${approx(avg.perDay * DAYS_PER_MONTH)} a month`));
    const table = h("div", { class: "info-table st-table st-avg__facts" });
    const often = avg.n >= 7 ? ` · about ${Math.round((avg.read / avg.n) * 7)} a week` : "";
    table.append(v1.row("Days you read", `${avg.read} of ${avg.n}${often}`));
    if (avg.read && avg.read < avg.n) table.append(v1.row("On those days", `${formatDuration(avg.ms / avg.read)} a day`));
    body.push(table);
    const range = avg.n === 1 ? formatDay(avg.from, day) : `${formatDay(avg.from, day)} – ${formatDay(avg.to, day)}`;
    const since = avg.est > 0 && v1.timedSince(days);
    const est = since ? ` Days before ${formatDay(since, day)} are estimated from your progress.` : "";
    const counts = span ? "Every day from first to last counts, read or not." : "The average counts every day, read or not.";
    body.push(h("p", { class: "st-note" }, `${range}. ${counts}${est}`));
  }
  const aside = span ? "while you read it" : windowPicker(avg, first, day, redraw);
  const node = h("section", { class: "st-section st-avgpanel" }, v1.label("On average", aside), ...body);
  return node;
}

// ---- Question 1: how much, in a given period --------------------------------------

function periodTabs(rerender) {
  const tabs = h("div", { class: "st-tabs", role: "tablist", "aria-label": "Period" });
  for (const [key, name] of PERIODS)
    tabs.append(
      h(
        "button",
        {
          class: "st-tab" + (period === key ? " is-on" : ""),
          role: "tab",
          "aria-selected": period === key ? "true" : "false",
          onclick: () => {
            period = key;
            offset = 0;
            rerender();
          },
        },
        name
      )
    );
  return tabs;
}

// The period `offset` steps back: { title, from, to, unit, buckets }. Day has
// no day buckets (its chart is by hour); the rest are the first version's.
function currentPeriod(day, days) {
  if (period !== "day") return v1.periodBuckets(period, day, days, offset);
  const k = addDays(day, offset);
  const title = offset === 0 ? "Today" : offset === -1 ? "Yesterday" : v1.dayName(k, day);
  return { title, from: k, to: k, unit: "day", buckets: null };
}

// A day's reading by hour, the reading day's order (4 AM → 4 AM). Null when
// the day's time has no hours to show (the backfilled days were made without).
function hourBuckets(rows, k, day) {
  const hours = new Array(24).fill(0);
  let ms = 0;
  for (const r of rows) {
    if (r.day !== k) continue;
    ms += r.ms;
    if (r.hours) r.hours.forEach((x, i) => (hours[i] += x));
  }
  const inHours = hours.reduce((a, b) => a + b, 0);
  if (!ms || inHours < ms / 2) return null;
  const now = new Date();
  const nowAt = (now.getHours() - DAY_START_HOUR + 24) % 24;
  const hh = (n) => String(n % 24).padStart(2, "0");
  const out = [];
  for (let i = 0; i < 24; i++) {
    const hr = (DAY_START_HOUR + i) % 24;
    out.push({
      ms: hours[hr],
      label: i % 4 === 0 ? hh(hr) : "",
      name: `${hh(hr)}:00 – ${hh(hr + 1)}:00`,
      current: k === day && i === nowAt,
      future: k === day && i > nowAt,
    });
  }
  return out;
}

// The second line of a period: how many of its days were read, then what was
// read — "read on 5 of 7 days · 4 chapters · 31K words"; for a day, its sittings.
function periodSub(days, p, day) {
  const end = p.to < day ? p.to : day;
  const s = v1.sumRange(days, p.from, end);
  const bits = [];
  if (p.unit === "day") {
    const sittings = days.get(p.from)?.sessions || 0;
    if (sittings) bits.push(v1.plural(sittings, "sitting"));
  } else {
    const span = daysBetween(p.from, end) + 1;
    bits.push(`read on ${v1.daysRead(days, p.from, end)} of ${v1.plural(span, "day")}`);
  }
  if (s.chapters) bits.push(v1.plural(s.chapters, "chapter"));
  if (s.words >= 1) bits.push(`${formatCompactNumber(Math.round(s.words))} words`);
  const est = v1.estimatedPart(s.ms, s.est);
  if (est) bits.push(est);
  const out = bits.join(" · ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

// The headline, its chart and the ‹ › to step through periods (or a swipe on
// the chart). A tapped bar takes over the headline until tapped again.
function totalsPanel({ rows, days, day, first, rerender, detail }) {
  const p = currentPeriod(day, days);
  const end = p.to < day ? p.to : day;
  const { ms, est } = v1.sumRange(days, p.from, end);
  const total = { k: p.title, v: ms ? v1.timeOf(ms, est) : p.from === day ? "Nothing yet" : "Nothing read", sub: periodSub(days, p, day) };

  const kEl = h("div", { class: "st-hero__k" });
  const vEl = h("div", { class: "st-hero__v" });
  const subEl = h("div", { class: "st-hero__sub" });
  const show = (x) => {
    kEl.textContent = x.k;
    vEl.textContent = x.v;
    subEl.textContent = x.sub || " ";
  };
  show(total);

  const canPrev = first < p.from;
  const canNext = offset < 0;
  const step = (d) => {
    if ((d < 0 && !canPrev) || (d > 0 && !canNext)) return;
    offset += d;
    rerender();
  };
  const nav = h(
    "div",
    { class: "st-hero__nav" },
    h("button", { class: "st-navbtn", "aria-label": `Previous ${p.unit}`, disabled: !canPrev, onclick: () => step(-1) }, svg(ICON.back)),
    h("button", { class: "st-navbtn st-navbtn--next", "aria-label": `Next ${p.unit}`, disabled: !canNext, onclick: () => step(1) }, svg(ICON.back))
  );

  let chart;
  if (p.unit === "day") {
    const hours = hourBuckets(rows, p.from, day);
    const pick = (i) => (i == null ? show(total) : show({ k: `${p.title}, ${hours[i].name}`, v: hours[i].ms ? formatDuration(hours[i].ms) : "Nothing read", sub: "" }));
    chart = hours ? v1.barChart(hours, { height: 90, aria: `Reading time by hour, ${p.title}. Tap a bar for its details.`, onPick: pick }) : null;
  } else {
    const buckets = p.buckets;
    const pick = (i) => {
      if (i == null) return show(total);
      const b = buckets[i];
      const sub = b.ms ? [detail(b), v1.estimatedPart(b.ms, b.est)].filter(Boolean).join(" · ") : "";
      show({ k: b.name, v: b.ms ? v1.timeOf(b.ms, b.est) : "Nothing read", sub });
    };
    const week = p.unit === "week";
    chart = v1.barChart(buckets, { height: week ? 126 : 110, values: week ? formatDuration : false, aria: `Reading time, ${p.title}. Tap a bar for its details.`, onPick: pick });
  }
  const swipeOn = chart || vEl;
  let touch = null;
  swipeOn.addEventListener("touchstart", (e) => (touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null), { passive: true });
  swipeOn.addEventListener("touchend", (e) => {
    if (!touch) return;
    const dx = e.changedTouches[0].clientX - touch.x;
    const dy = e.changedTouches[0].clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx > 0 ? -1 : 1);
  });
  const key = chart && p.buckets?.some((b) => b.est > 0) ? v1.estimatedKey(v1.timedSince(days), day) : null;
  const node = h("section", { class: "st-hero st-hero--v2" }, h("div", { class: "st-hero__head" }, kEl, nav), vEl, subEl, chart, key);
  return { node, p };
}

// The heatmap opens the day tapped above, in the Day tab.
function dayPicker(days, day, first, detail, rerender) {
  const picked = period === "day" ? addDays(day, offset) : null;
  return v1.heatmapSection(days, day, first, detail, {
    picked,
    onPick: (k) => {
      period = "day";
      offset = -daysBetween(k, day);
      rerender();
      document.querySelector("#stats-screen .st-hero")?.scrollIntoView({ block: "start", behavior: "smooth" });
    },
  });
}

// ---- The page, for any scope --------------------------------------------------
//
// One page, filtered: the whole library, a series, or one book (volume). Every
// section is a sum over the scope's books; only two things depend on the
// level — the header (a book or series has a cover and a place) and the list
// of what's inside it read in the period (the library's books and series, a
// series' volumes; a book has none). Tapping one narrows the page to it,
// keeping the period on screen; Back widens it again (statsview.js narrowTo).

export function renderScope2(content, scope) {
  const all = scope.kind === "all";
  const ids = v1.idsOf(scope);
  const rows = statRows(ids);
  const days = v1.byDay(rows);
  const day = v1.today();
  const first = v1.firstDayOf(days);
  const rerender = () => v1.renderStats(scope.kind, scope.id, { keep: true });

  if (!all) content.append(v1.bookHeader(scope));
  content.append(periodTabs(rerender));
  if (!first) {
    content.append(h("p", { class: "st-empty" }, "Nothing read yet. Your reading time shows up here once you start."));
    return;
  }
  // What a span held: the library's books in it, or this book's (series') chapters and words.
  const detail = all ? (from, to) => v1.shelfDetail(rows, from, to) : (from, to) => v1.workDetail(v1.sumRange(days, from, to));

  // 1. How much, in this period — and in what.
  const { node, p } = totalsPanel({ rows, days, day, first, rerender, detail: (b) => detail(b.from, b.to) });
  content.append(node);
  const inside = all ? v1.perShelf(rows, p.from, p.to) : scope.kind === "series" ? volumesIn(scope.series, rows, p.from, p.to) : [];
  if (inside.length) {
    // The first few; the rest a tap away, in place (and folded back the same way).
    const key = scope.kind + ":" + (scope.id ?? "");
    const open = listOpen === key;
    const list = h("div", { class: "st-books" });
    for (const e of open ? inside : inside.slice(0, SHELF_MAX)) list.append(v1.bookRow(e, rows, p.from, p.to, day));
    const toggle =
      inside.length > SHELF_MAX
        ? h(
            "button",
            {
              type: "button",
              class: "st-dev__btn st-books__more",
              "aria-expanded": String(open),
              onclick: () => {
                listOpen = open ? null : key;
                rerender();
              },
            },
            open ? "Show fewer" : `Show all ${inside.length}`
          )
        : null;
    content.append(h("section", { class: "st-section" }, v1.label(all ? "Books" : "Volumes"), list, toggle));
  }

  // 2. How you usually read it — on its own, set against nothing above. A
  // book (series) you've finished: while you were reading it.
  const finished = !all && scope.books.every((b) => bookPercent(b) >= 100);
  content.append(averagePanel(days, first, day, finished ? v1.totals(days) : null));

  // The rest: the reading days (each opens above), what it adds up to, the pace.
  content.append(h("div", { class: "st-divider" }, h("span", null, `Since ${formatDay(first, day)}`)));
  content.append(dayPicker(days, day, first, (k) => detail(k, k), rerender));
  const measured = trackedPace(ids) || trackedPace();
  content.append(inAll(scope, rows, days, day, paceFor(ids), !!measured));
}

// A series' volumes read in [from, to], in volume order, as Books-list entries.
function volumesIn(s, rows, from, to) {
  const per = new Map();
  for (const r of rows) {
    if (r.day < from || r.day > to || r.ms <= 0) continue;
    const x = per.get(r.bookId) || { ms: 0, est: 0 };
    x.ms += r.ms;
    if (r.bf) x.est += r.ms;
    per.set(r.bookId, x);
  }
  const out = [];
  for (const b of seriesVolumes(s)) {
    const x = per.get(b.id);
    if (!x || x.ms < v1.MIN_DAY_MS) continue; // a glance, not reading (see perShelf)
    const name = stripVolume(displayTitle(b));
    out.push({ key: "b:" + b.id, kind: "book", id: b.id, title: `Vol. ${volumeNumber(s, b)}${name ? " · " + name : ""}`, cover: b, ...x });
  }
  return out;
}

// What it all adds up to — time and words read since the start — the pace, and
// when in the day you read. No bests (longest day, best week…): records are a
// comparison too, and this screen makes none.
function inAll(scope, rows, days, day, pace, measured) {
  const t = v1.totals(days);
  const est = v1.sumRange(days, t.first, day).est;
  const read = scope.books.reduce((n, b) => n + wordsRead(b), 0);
  const table = h("div", { class: "info-table st-table" });
  table.append(v1.row("Time read", [v1.timeOf(t.ms, est), v1.estimatedPart(t.ms, est)].filter(Boolean).join(" · ")));
  if (read) table.append(v1.row("Words read", formatCompactNumber(read)));
  table.append(v1.row("Pace", measured ? `${v1.wpm(pace)} words / min` : `≈ ${v1.wpm(pace)} words / min · assumed`));
  return h("section", { class: "st-section" }, v1.label("In all"), table, v1.whenYouRead(rows));
}
