// =========================================================================
// Developer mode (Settings → General, src/lib/features.js devOn): the stats
// screens end with "Stored data", exactly what they are drawn from, so the
// numbers can be checked against how you actually read.
//
// The tracker as it stands (the session being timed, or the one just left and
// still resumable), the last sessions in plain words ("Reading session · Long
// Road · 21:04 → 21:12 · 8 min", from each row's log), then every row of the `stats` store for the screen's scope
// — one per book per reading day (days turn at 4 AM) — newest day first, each
// opening onto a plain-words summary, its sessions, its fields to the second, its time by clock hour and its raw
// JSON. "Copy JSON" puts the scope's rows on the clipboard.
// =========================================================================
import { h } from "./dom.js";
import { bookById } from "./state.js";
import { displayTitle } from "./reading.js";
import { statRows, trackerState } from "./stats.js";
import { formatExact, formatDuration, formatDay, dayDate, addDays, DAY_START_HOUR } from "./lib/stats.js";

const DAYS_SHOWN = 30; // then "Show all"
const RECENT = 10; // sessions listed at the top
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// What each stored field means (src/stats.js).
const FIELDS = [
  ["ms", "time read", formatExact],
  ["paceMs", "time on unfinished chapters (pace)", formatExact],
  ["words", "words credited", (v) => (v || 0).toLocaleString("en-US", { maximumFractionDigits: 1 })],
  ["chapters", "chapters finished", String],
  ["sessions", "sittings of a minute or more", String],
  ["best", "longest sitting", formatExact],
];

const kv = (k, v) => h("div", { class: "info-trow" }, h("span", { class: "info-trow__k" }, k), h("span", { class: "info-trow__v" }, v));
const titleOf = (id) => {
  const b = bookById(id);
  return b ? displayTitle(b) : `deleted book (${id})`;
};
const ago = (ts) => `${formatExact(Date.now() - ts)} ago`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
// "10:54" — a moment's local clock time.
const hm = (ts) => {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
// "8 min", "1 h 04" — or seconds under a minute.
const dur = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : formatDuration(ms));
const dayLabel = (day, today) =>
  day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : `${DOW[dayDate(day).getDay()]}, ${formatDay(day, today)}`;

// One logged session in plain words, its exact time read beside it:
// "Reading session · Long Road · 21:04 → 21:12 · 8 min (2 min away)".
function sessionLine(e, bookId, prefix = null) {
  const away = e.to - e.from - e.ms;
  const bits = [prefix, "Reading session", bookId ? titleOf(bookId) : null, `${hm(e.from)} → ${hm(e.to)}`, dur(e.ms) + (away >= 60000 ? ` (${dur(away)} away)` : "")];
  const text = bits.filter(Boolean).join(" · ") + (e.ms < 60000 ? " — under a minute, not a sitting" : "");
  return h("div", { class: "st-dev__entry" }, h("span", null, text), h("span", { class: "st-dev__exact" }, formatExact(e.ms)));
}

// The last sessions across the scope, newest first.
function recentSessions(rows, today) {
  const all = [];
  for (const r of rows) for (const e of r.log || []) all.push({ e, r });
  all.sort((a, b) => b.e.from - a.e.from);
  const box = h("div", { class: "st-dev__log" });
  if (!all.length) box.append(h("p", { class: "st-note" }, "No session logged yet. Sessions are logged from Dec 4, 2026 on — read a bit and they show up here."));
  for (const { e, r } of all.slice(0, RECENT)) box.append(sessionLine(e, r.bookId, dayLabel(r.day, today)));
  return box;
}

// A row's totals in a sentence: "Read 1 h 47 in 2 sittings (longest 53 min),
// between 08:00 and 23:00. 2 chapters finished, about 25,862 words."
function rowSummary(r) {
  if (r.bf) return `Backfilled: ${dur(r.ms)} made from your progress at a set pace, not timed.`;
  // Hours in reading-day order (4 AM first), for the first and last one read.
  const order = Array.from({ length: 24 }, (_, i) => (DAY_START_HOUR + i) % 24).filter((hr) => r.hours?.[hr] > 0);
  const hh = (n) => `${String(n % 24).padStart(2, "0")}:00`;
  const when = order.length ? `, between ${hh(order[0])} and ${hh(order[order.length - 1] + 1)}` : "";
  const sittings = r.sessions ? ` in ${plural(r.sessions, "sitting")}${r.best ? ` (longest ${dur(r.best)})` : ""}` : "";
  const work = [];
  if (r.chapters) work.push(`${plural(r.chapters, "chapter")} finished`);
  if (r.words >= 1) work.push(`about ${Math.round(r.words).toLocaleString("en-US")} words`);
  return `Read ${dur(r.ms)}${sittings}${when}.${work.length ? " " + work.join(", ") + "." : ""}`;
}

function trackerTable() {
  const t = trackerState();
  const table = h("div", { class: "info-table st-table" });
  const session = (s) => `${titleOf(s.bookId)} · ${formatExact(s.ms)}${s.counted ? "" : " (under a minute: not a sitting yet)"}`;
  table.append(kv("Timing now", t.live ? `${session(t.live)} · last activity ${ago(t.live.last)}` : "nothing (no book open)"));
  if (t.paused) {
    const left = t.idleGap - (Date.now() - t.paused.last);
    table.append(kv("Last session", `${session(t.paused)} · left ${ago(t.paused.last)} · ${left > 0 ? `resumes if reopened within ${formatExact(left)}` : "over"}`));
  }
  table.append(kv("Chapter on screen", t.fresh ? "unfinished — its time counts for the pace" : "finished — its time doesn't count for the pace"));
  table.append(kv("Unsaved rows", String(t.unsaved)));
  return table;
}

// A row as stored, one field a line (its 24 hours on one), one line per
// logged session.
function rawJson(r) {
  const lines = Object.entries(r).map(([k, v]) =>
    k === "log" && Array.isArray(v) ? ` "log": [\n${v.map((e) => "  " + JSON.stringify(e)).join(",\n")}\n ]` : ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`
  );
  return `{\n${lines.join(",\n")}\n}`;
}

// One stored row: a summary, its sessions, its fields, its hours, its JSON.
function rowDetail(r) {
  const log = r.log?.length
    ? h("div", { class: "st-dev__log" }, ...r.log.map((e) => sessionLine(e)))
    : r.bf
      ? null
      : h("p", { class: "st-note" }, "No sessions logged for this day (logged from Dec 4, 2026 on).");
  const table = h("div", { class: "info-table st-table" });
  for (const [k, what, fmt] of FIELDS) table.append(kv(`${k} · ${what}`, r[k] == null ? "—" : fmt(r[k])));
  if (r.bf) table.append(kv("bf · backfilled", "yes — made from progress at a set pace, not timed"));
  const hours = (r.hours || []).map((ms, i) => [i, ms]).filter(([, ms]) => ms > 0);
  const sum = hours.reduce((n, [, ms]) => n + ms, 0);
  table.append(
    kv(
      "hours · time by clock hour",
      hours.length ? hours.map(([i, ms]) => `${String(i).padStart(2, "0")}h ${formatExact(ms)}`).join(" · ") + (Math.abs(sum - r.ms) >= 1000 ? ` (sum ${formatExact(sum)})` : "") : "none"
    )
  );
  return h("div", { class: "st-dev__row" }, h("div", { class: "st-dev__book" }, titleOf(r.bookId)), h("p", { class: "st-dev__summary" }, rowSummary(r)), log, table, h("pre", { class: "st-dev__json" }, rawJson(r)));
}

function dayItem(day, rows, today) {
  const ms = rows.reduce((n, r) => n + r.ms, 0);
  const bf = rows.some((r) => r.bf) ? " · backfilled" : "";
  const name = `${DOW[dayDate(day).getDay()]}, ${formatDay(day, today)}`;
  return h(
    "details",
    { class: "st-dev__day" },
    h("summary", null, h("span", null, `${day} · ${name}`), h("span", { class: "st-dev__sum" }, `${formatExact(ms)} · ${rows.length} row${rows.length === 1 ? "" : "s"}${bf}`)),
    ...rows.map(rowDetail)
  );
}

/**
 * The "Stored data" section for a stats screen: `ids` the scope's book ids
 * (null: every row, those of deleted books included), `today` the reading day.
 */
export function devStatsSection(ids, today) {
  const rows = statRows(ids).sort((a, b) => (a.day === b.day ? a.bookId.localeCompare(b.bookId) : a.day < b.day ? 1 : -1));
  const perDay = new Map();
  for (const r of rows) {
    if (!perDay.has(r.day)) perDay.set(r.day, []);
    perDay.get(r.day).push(r);
  }
  const total = rows.reduce((n, r) => n + r.ms, 0);
  const bf = rows.filter((r) => r.bf).length;

  const status = h("span", { class: "st-dev__status", role: "status" });
  const copy = h(
    "button",
    {
      class: "st-dev__btn",
      type: "button",
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(JSON.stringify(rows, null, 1));
          status.textContent = `Copied ${rows.length} rows`;
        } catch {
          status.textContent = "Couldn't copy — the browser refused the clipboard";
        }
      },
    },
    "Copy JSON"
  );

  const list = h("div", { class: "st-dev__days" });
  const days = [...perDay];
  const show = (n) => {
    list.innerHTML = "";
    for (const [day, rs] of days.slice(0, n)) list.append(dayItem(day, rs, today));
    if (days.length > n) list.append(h("button", { class: "st-dev__btn st-dev__more", type: "button", onclick: () => show(days.length) }, `Show all ${days.length} days`));
  };
  show(DAYS_SHOWN);

  return h(
    "section",
    { class: "st-section st-dev" },
    h("div", { class: "st-head" }, h("span", { class: "lib-label" }, "Stored data"), h("span", { class: "st-head__aside" }, "developer mode")),
    h("p", { class: "st-note st-dev__intro" }, "What these stats are drawn from: one row per book per reading day (days turn at 4 AM). Times are h:mm:ss."),
    h("div", { class: "st-dev__sub" }, "Tracker"),
    trackerTable(),
    h("div", { class: "st-dev__sub" }, "Last sessions"),
    recentSessions(rows, today),
    h("div", { class: "st-dev__sub" }, "Rows"),
    h(
      "div",
      { class: "st-dev__bar" },
      h("span", null, `${rows.length} rows · ${perDay.size} days · ${formatExact(total)}${bf ? ` · ${bf} backfilled` : ""}`),
      copy
    ),
    status,
    list
  );
}
