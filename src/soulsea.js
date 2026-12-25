// =========================================================================
// SOUL SEA — Shadow Slave only: Sunny's inventory (Memories, Echoes, Shadows,
// Attributes, Aspect, abilities, Flaw, rank) as of where you are in the book.
//
// The data (soul-sea/shadow-slave.json, made by scripts/soul-sea) holds no book
// text: just item names and references — [chapter, paragraph, fingerprint] —
// to the rune sheets. Those are read from the reader's own epubs
// (any imported volume of the series) and a paragraph is shown only when its
// fingerprint matches, so everything on screen is the book's own words.
//
// Spoilers: what happens in a chapter shows only from the next one on — the
// panel holds what Sunny had when the chapter on screen began, so opening it
// mid-chapter never gives away what the chapter is about to bring.
// =========================================================================
import { openEpub as openEpubBytes } from "./epub.js";
import data from "./soul-sea/shadow-slave.json";
import { h, svg, ICON } from "./dom.js";
import { books, seriesById } from "./state.js";
import { displayTitle } from "./reading.js";
import { parseChapterLabel } from "./lib/text.js";
import { baseHref } from "./lib/chapters.js";
import { textKey, textSig, sigSimilarity } from "./lib/proof-key.js";
import { descText, cap, tidyStory } from "./lib/rune-sheet.js";
import { armOverlay, closeOverlay } from "./router.js";
import { realChapter, onProofChange } from "./proof.js";
import { soulSeaBadgeSvg } from "./lib/soul-sea-badge.js";

const MATCH = /shadow\s*slave/i;

/** The Soul Sea data for a library book, or null when it isn't Shadow Slave. */
export function soulSeaFor(lib) {
  if (!lib) return null;
  const s = lib.seriesId ? seriesById(lib.seriesId) : null;
  return [displayTitle(lib), lib.title, s?.name].some((t) => MATCH.test(t || "")) ? data : null;
}

// ---- the top-bar badge ---------------------------------------------------------------
// Sunny's Shadow Cores, the black suns of his Soul Sea (ch 16), on a tilted orbit:
// as many as he has before the chapter on screen (same spoiler rule as the panel).
// No sea drawn — at icon size it only muddied what the mark is. "Dormant" is only the rank of a young core, still a
// core: no different look. Drawn like the other top-bar icons, in the button's colour.

// [first chapter, cores] after each change of the core stat.
let coreSteps = null;
function coresAt(num) {
  if (!coreSteps) {
    coreSteps = [];
    const values = [];
    for (const e of data.events) {
      if (e.id !== "core" || e.type !== "set") continue;
      values.push(e.value);
      coreSteps.push([e.at[0], coreCount(values).n]);
    }
  }
  const last = Math.min(num - 1, data.reviewedThrough);
  let at = [0, 1]; // before the Awakening: the one core he starts with
  for (const s of coreSteps) if (s[0] <= last) at = s;
  return Math.max(1, Math.min(7, at[1] || 1));
}

/** The badge for the chapter on screen (its number), as SVG markup. */
export function soulSeaBadge(num, size = 22) {
  return soulSeaBadgeSvg(coresAt(num || 0), size);
}

// ---- reading the book's paragraphs from the imported volumes ----------------------

let chapterMap = null; // chapter number → { book, href }
function locate(num) {
  if (!chapterMap) {
    chapterMap = new Map();
    for (const b of books.filter(soulSeaFor))
      for (const e of b.chapters || []) {
        const n = parseChapterLabel(e.label).num;
        if (n != null && !chapterMap.has(n)) chapterMap.set(n, { book: b, href: baseHref(e.href) });
      }
  }
  return chapterMap.get(num) || null;
}

const epubs = new Map(); // library book id → Promise<epub.js Book>
const chapterParas = new Map(); // chapter number → Promise<string[] | null>

function openEpub(lib) {
  if (!epubs.has(lib.id))
    epubs.set(
      lib.id,
      lib.fileBlob.arrayBuffer().then((buf) => openEpubBytes(buf))
    );
  return epubs.get(lib.id);
}

function parasOf(num) {
  if (!chapterParas.has(num))
    chapterParas.set(
      num,
      (async () => {
        const loc = locate(num);
        if (!loc) return null;
        const b = await openEpub(loc.book);
        const section =
          b.spine.get(loc.href) ||
          b.spine.spineItems.find((s) => s.href === loc.href || s.href.endsWith("/" + loc.href) || loc.href.endsWith("/" + s.href));
        if (!section) return null;
        const root = await section.load(b.load.bind(b));
        const out = [...root.querySelectorAll("p")].map((p) => p.textContent);
        section.unload();
        // A rewritten copy the reader replaced with the real chapter (proofreading,
        // while it's on) reads as the real one — what the timeline points at.
        return (await realChapter(section.href, out)) ?? out;
      })().catch(() => null)
    );
  return chapterParas.get(num);
}

/**
 * The text of one referenced paragraph in the reader's copy: the same text, or —
 * when the copy differs a little (a typo fixed, a proofread epub) — the paragraph
 * near the same place whose similarity signature (`g`) nearly matches, so a small
 * edit never hides a rune line. Otherwise nothing: never a different paragraph.
 */
const lenOf = (fp) => parseInt(fp.split(".")[1], 36);
async function paragraph(ch, p, fp, g) {
  const ps = await parasOf(ch);
  if (!ps) return null;
  if (ps[p] != null && textKey(ps[p]) === fp) return ps[p];
  const same = ps.find((t) => textKey(t) === fp);
  if (same != null || !g) return same ?? null;
  let best = null;
  for (let q = Math.max(0, p - 6); q <= Math.min(ps.length - 1, p + 6); q++) {
    const len = lenOf(textKey(ps[q]));
    if (Math.abs(len - lenOf(fp)) > 0.25 * lenOf(fp)) continue;
    const sim = sigSimilarity(textSig(ps[q]), g);
    if (sim >= 0.75 && (!best || sim > best.sim || (sim === best.sim && Math.abs(q - p) < Math.abs(best.q - p)))) best = { q, sim };
  }
  return best ? ps[best.q] : null;
}

// ---- replaying the timeline -------------------------------------------------------

/** Sunny's Soul Sea after every event up to chapter `last`, included. */
function stateAt(last) {
  const s = {};
  const get = (id) => (s[id] ??= { id, kind: data.entries[id]?.kind, sheet: null });
  for (const e of data.events) {
    if (e.at[0] > last) continue;
    const x = get(e.id);
    if (e.type === "gain") Object.assign(x, { held: true, name: e.name, label: e.label, since: e.at[0], lost: null });
    else if (e.type === "lose") Object.assign(x, { held: false, lost: e.at[0], how: e.how });
    else if (e.type === "become") {
      Object.assign(x, { held: false, lost: e.at[0], how: "became", into: e.to });
      Object.assign(get(e.to), { held: true, name: e.name, since: e.at[0], from: e.id });
    } else if (e.type === "name") x.name = e.value;
    else if (e.type === "set") {
      const before = x.id === "core" && x.values ? coreCount(x.values).n : 0;
      Object.assign(x, { held: true, value: e.value, since: e.at[0], values: [...(x.values || []), e.value] });
      // A new core starts the count of shadow fragments over, towards the next thousand
      // (a fifth core: 0 / 5000) — until the runes or the story give the number.
      const now = x.id === "core" ? coreCount(x.values).n : 0;
      if (before && now > before) {
        const f = get("fragments");
        Object.assign(f, { held: true, value: `0/${now * 1000}`, since: e.at[0], values: [...(f.values || []), `0/${now * 1000}`] });
      }
    }
    else if (e.type === "runes") {
      x.sheet = e; // each sheet already carries the earlier lines (see build.mjs)
      // a newer sheet supersedes facts told in prose — those it prints itself (`s`), not ones carried from older sheets
      for (const k of e.sheet.s ?? e.sheet.f.map(([k]) => k)) delete x.facts?.[k];
    } else if (e.type === "told" && e.for) (x.toldFor ??= {})[e.for.toLowerCase()] = e; // what one listed name does
    else if (e.type === "told") x.told = e; // how the story describes it (no runes, or none describing it)
    else if (e.type === "fact") (x.facts ??= {})[e.label] = e.value; // "now a Transcendent Devil"
    else if (e.type === "source") Object.assign(x, { source: e.value, sourceItem: e.item });
  }
  return s;
}

// ---- the panel ----------------------------------------------------------------------

const SECTIONS = [
  ["aspect", "Aspect"],
  ["legacy", "Aspect Legacy"],
  ["relic", "Legacy Relics"],
  ["ability", "Abilities"],
  ["flaw", "Flaw"],
  ["attribute", "Attributes"],
  ["memory", "Memories"],
  ["echo", "Echoes"],
  ["shadow", "Shadows"],
];
const HOW = { destroyed: "Destroyed", given: "Given away", consumed: "Consumed", lost: "Lost", sold: "Sold", stolen: "Stolen", freed: "Set free", lent: "Lent", became: "Evolved" };

let root = null;
let live = null; // the chapter on screen: { num }
const expanded = new Set();
const opening = new Set(); // rows tapped open, their text still being read
let greet = false; // the Spell's greeting fades in, once per opening of the panel

export const soulSeaOpen = () => !!root && !root.hidden;

/** Open the panel for the chapter on screen, { num }. */
export function openSoulSea(point) {
  chapterMap = null; // the library may have changed since last time
  live = point;
  if (!root) {
    root = h("div", { class: "soulsea", role: "dialog", "aria-label": "Soul Sea" });
    document.body.append(root);
  }
  root.hidden = false;
  greet = true;
  // The greeting sits on top: the panel waits for its text (a moment, the first
  // time only) rather than draw without it and then push everything down.
  const spell = recentSpell();
  const got = spell && load([spell]);
  if (got instanceof Promise) {
    root.replaceChildren(header(contextLine()));
    got.then(() => soulSeaOpen() && live === point && render());
  } else render();
  armOverlay(() => {
    root.hidden = true;
    root.replaceChildren();
    // Each opening starts fresh: everything folded, at the top.
    expanded.clear();
    opening.clear();
  });
}

const contextLine = () => (live.num ? `${data.character} · Chapter ${live.num}` : null);
// Everything before the chapter on screen (and no further than what's mapped).
const lastChapter = () => Math.min(live.num - 1, data.reviewedThrough);
// What the Spell itself had to say of late (its greeting, 2977).
function recentSpell() {
  if (!live.num) return null;
  const last = lastChapter();
  return data.events.filter((e) => e.type === "spell" && e.at[0] > last - RECENT && e.at[0] <= last).at(-1);
}

// A quick look over the page, not a level deeper: closed with an ✕ at the top
// right, under the thumb that just tapped the Soul Sea button (same corner of
// the top bar). Full screen on a phone, a side panel on wide screens; Back
// closes it too.
function header(context) {
  const close = h("button", { class: "ch-bar__icon", "aria-label": "Close", onclick: () => closeOverlay() }, svg(ICON.close));
  const titles = h("div", { class: "ch-bar__titles" }, h("div", { class: "ch-bar__title" }, "Soul Sea"), context ? h("div", { class: "ch-bar__context" }, context) : null);
  return h("div", { class: "ch-bar soulsea__bar" }, titles, close);
}

// "Shadow Cores: [5/7]" → Shadow Cores · 5 / 7. The book also says it in words once
// ("His soul possessed six cores now", "the seventh, final core"): the count is that
// number, out of the last maximum the runes showed.
const NUMBER = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7 };
// "1944/5000" → 1944 / 5000. A count the story gives in words ("close to two thousand
// and five hundred") becomes a number too, "~" when the story says it's about that,
// out of the last maximum the runes showed: ~2500 / 5000.
const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function wordsToNumber(t) {
  let total = 0;
  let cur = 0;
  let any = false;
  for (const w of t.toLowerCase().split(/[\s-]+/)) {
    if (w in UNITS) cur += UNITS[w];
    else if (w === "hundred") cur = (cur || 1) * 100;
    else if (w === "thousand") (total += (cur || 1) * 1000), (cur = 0);
    else if (w === "and") continue;
    else if (any) break;
    else continue;
    any = true;
  }
  return any ? total + cur : null;
}
function fragmentStat(x) {
  const label = data.entries[x.id].label;
  const n = x.value.match(/^(\d+)\/(\d+)$/);
  if (n) return [label, `${n[1]} / ${n[2]}`];
  const num = wordsToNumber(x.value);
  if (num == null) return [label, cap(x.value)];
  const about = /\b(close to|almost|nearly|about|around|roughly|over|more than)\b/i.test(x.value) ? "~" : "";
  const max = [...(x.values || [])].reverse().map((v) => v.match(/\/(\d+)$/)?.[1]).find(Boolean);
  return [label, `${about}${num}${max ? " / " + max : ""}`];
}

// How many cores, after each of these values in turn: "[5/7]", "six cores", "His fifth
// one" — or "a new Shadow Core", one more than before. `n` is 0 when none says.
const ORDINAL_WORD = /\b(one|two|three|four|five|six|seven|first|second|third|fourth|fifth|sixth|seventh)\b/i;
function coreCount(values) {
  let n = 0;
  let max = null;
  for (const v of values) {
    const r = v.match(/\[(\d+)\/(\d+)\]/);
    const w = /\bcores?\b/i.test(v) && v.match(ORDINAL_WORD);
    if (r) [n, max] = [+r[1], r[2]];
    else if (w) n = NUMBER[w[1].toLowerCase()];
    else if (/\bnew\b[\w ]*\bcore\b/i.test(v) && n) n += 1;
    else if (/\bCore:/.test(v)) n ||= 1; // "Shadow Core: Dormant" — the one he starts with
  }
  return { n, max };
}
function coreStat(x) {
  const runes = [...x.values].reverse().find((v) => /\[\d+\/\d+\]/.test(v));
  const label = (x.value.match(/^\s*([A-Z][\w ]*?):/) || runes?.match(/^\s*([A-Z][\w ]*?):/))?.[1] ?? "Core";
  const { n, max } = coreCount(x.values);
  const counted = /\[\d+\/\d+\]/.test(x.value) || (/\bcores?\b/i.test(x.value) && (ORDINAL_WORD.test(x.value) || /\bnew\b/i.test(x.value)));
  if (n && counted) return [label, `${n}${max ? " / " + max : ""}`];
  return [label, x.value.replace(/^\s*[A-Z][\w ]*?:\s*/, "").replace(/\.$/, "")];
}

function render() {
  if (!live.num) {
    root.replaceChildren(header(contextLine()), h("p", { class: "soulsea__note" }, "Open a chapter first."));
    return;
  }
  const last = lastChapter();
  const st = stateAt(last);
  current = st;
  const items = Object.values(st);
  recentFrom = last - RECENT + 1;

  const scroller = root.querySelector(".soulsea__body");
  const keepScroll = scroller?.scrollTop || 0;
  const body = h("div", { class: "soulsea__body" });

  const spell = recentSpell();
  if (spell) body.append(announcement(spell));

  // What changed over the last few chapters, latest first.
  const recent = data.events.filter((e) => e.at[0] >= recentFrom && e.at[0] <= last && st[e.id]?.kind !== "stat").reverse();
  const chip = (x, mod, text) => h("button", { class: "soulsea__change soulsea__change--" + mod, onclick: () => focusItem(x) }, text);
  const groups = [
    // gained and still held (one lost since is under "Recently lost")
    ["Recently gained", recent.filter((e) => e.type === "gain" && st[e.id].held).map((e) => chip(st[e.id], "gain", "+ " + nameOf(st[e.id])))],
    ["Recently evolved", recent.filter((e) => e.type === "become").map((e) => chip(st[e.to], "evolve", `${nameOf(st[e.id])} → ${nameOf(st[e.to])}`))],
    ["Recently lost", recent.filter((e) => e.type === "lose" && !st[e.id].held).map((e) => chip(st[e.id], "lose", "− " + nameOf(st[e.id])))],
  ];
  // The True Name and the Master are stats, but gaining or losing one is news like any other.
  const news = {};
  for (const id of ["master", "true-name"]) {
    const n = (news[id] = statChange(id, last));
    if (!n) continue;
    const text = `${n.gained ? "+" : "−"} ${data.entries[id].label}: ${n.name}`;
    groups[n.gained ? 0 : 2][1].unshift(chip(st[id], n.gained ? "gain" : "lose", text));
  }
  for (const [label, chips] of groups)
    if (chips.length) body.append(h("h3", { class: "soulsea__h" }, label), h("div", { class: "soulsea__changes" }, chips));

  const STAT_ORDER = ["true-name", "rank", "class", "core", "fragments", "master"];
  const stats = items.filter((x) => x.kind === "stat" && x.held).sort((a, b) => STAT_ORDER.indexOf(a.id) - STAT_ORDER.indexOf(b.id));
  if (stats.length)
    body.append(
      h(
        "div",
        { class: "soulsea__stats" },
        stats.map((x) => {
          const [k, v] =
            x.id === "core" ? coreStat(x) : x.id === "fragments" ? fragmentStat(x) : [data.entries[x.id].label, x.value];
          const isNew = news[x.id]?.gained;
          return h(
            "div",
            { class: "soulsea__stat", dataset: { id: x.id } },
            h("span", { class: "soulsea__stat-k" }, k, isNew ? h("span", { class: "soulsea__new" }, "New") : null),
            h("span", { class: "soulsea__stat-v" }, v));
        })
      )
    );

  let shown = 0;
  for (const [kind, label] of SECTIONS) {
    const held = items.filter((x) => x.kind === kind && x.held);
    if (!held.length) continue; // an empty section would hint at what's to come
    shown += held.length;
    body.append(h("h3", { class: "soulsea__h" }, label, h("span", { class: "soulsea__count" }, String(held.length))));
    body.append(h("div", { class: "soulsea__list" }, held.map((x) => row(x, false))));
  }
  if (!shown && !stats.length) body.append(h("p", { class: "soulsea__empty-state" }, "Nothing in Sunny’s Soul Sea yet."));

  const gone = items.filter((x) => x.held === false && x.kind !== "stat");
  if (gone.length) {
    const open = expanded.has("#gone");
    body.append(
      h(
        "button",
        { class: "soulsea__h soulsea__h--toggle", "aria-expanded": String(open), onclick: () => toggle("#gone") },
        svg(ICON.chevron),
        "No longer held",
        h("span", { class: "soulsea__count" }, String(gone.length))
      )
    );
    if (open) body.append(h("div", { class: "soulsea__list" }, gone.map((x) => row(x, true))));
  }

  if (live.num > data.reviewedThrough)
    body.append(h("p", { class: "soulsea__note" }, `The Soul Sea is mapped up to chapter ${data.reviewedThrough} so far.`));

  root.replaceChildren(header(contextLine()), body);
  body.scrollTop = keepScroll;
}

// A "Recently …" chip → open that item (inside "No longer held" if it's gone) and bring it into view.
function focusItem(x) {
  whenRead(x, () => {
    if (!x.held) expanded.add("#gone");
    expanded.add(x.id);
    render();
    const body = root.querySelector(".soulsea__body");
    const row = body.querySelector(`:is(.soulsea__row, .soulsea__stat)[data-id="${x.id}"]`);
    if (row) body.scrollTo({ top: row.offsetTop - 12, behavior: "smooth" });
  });
}

// An item opens in one go, whole: its text is read from the epub first (a moment,
// the first time), never an empty row that then grows. Meanwhile its chevron turns,
// so the tap is answered; a second tap calls it off.
function whenRead(x, open) {
  const got = load(textsOf(x));
  if (got instanceof Map) return open();
  opening.add(x.id);
  markOpening(x.id, true);
  got.then(() => {
    if (opening.delete(x.id)) open();
  });
}
const markOpening = (id, on) => root.querySelector(`.soulsea__row[data-id="${id}"]`)?.classList.toggle("soulsea__row--opening", on);
function toggleItem(x) {
  if (opening.delete(x.id)) markOpening(x.id, false);
  else if (expanded.has(x.id)) toggle(x.id);
  else whenRead(x, () => toggle(x.id));
}

/** A True Name or Master gained or lost over the last few chapters: { name, gained }, or null. */
function statChange(id, last) {
  let name = null;
  let change = null;
  for (const e of data.events) {
    if (e.id !== id || e.type !== "set" || e.at[0] > last) continue;
    const now = e.value === "—" ? null : e.value;
    if (now !== name && e.at[0] >= recentFrom) change = { name: now || name, gained: !!now };
    name = now;
  }
  return change;
}

// The Spell's words, from the reader's own copy — nothing at all when it lacks them.
function announcement(e) {
  const box = h("div", { class: "soulsea__spell" });
  const draw = (texts) => {
    const ps = e.paras.map((r) => texts.get(refKey(e, r)));
    if (ps.every((t) => t != null)) box.append(...ps.map((t) => h("p", null, t.trim())));
  };
  const got = load([e]);
  if (got instanceof Map) draw(got);
  else got.then(draw);
  // Fades in each time the panel opens, not on every redraw (opening an item).
  if (greet) box.classList.add("soulsea__spell--in");
  greet = false;
  return box;
}

const nameOf = (x) => x.name || `“${x.label}”`;
// A change stays "recent" for this many chapters, so the last gains still show a
// few chapters on (changes come every nine chapters or so).
const RECENT = 15;
let recentFrom = 0; // the first chapter that counts as recent
let current = {}; // id → item, in the state being drawn
const stateOf = (id) => current[id];
const toggle = (key) => (expanded.has(key) ? expanded.delete(key) : expanded.add(key), render());

function row(x, gone) {
  const open = expanded.has(x.id);
  const isNew = !gone && x.since >= recentFrom;
  const head = h(
    "button",
    { class: "soulsea__row-head", "aria-expanded": String(open), onclick: () => toggleItem(x) },
    h("span", { class: "soulsea__name" + (x.name ? "" : " soulsea__name--label") }, nameOf(x)),
    isNew ? h("span", { class: "soulsea__new" }, "New") : null,
    gone ? h("span", { class: "soulsea__meta" }, HOW[x.how] || "Lost") : null,
    h("span", { class: "soulsea__chev" }, svg(ICON.chevron))
  );
  const out = h("div", { class: "soulsea__row" + (gone ? " soulsea__row--gone" : "") + (open ? " soulsea__row--open" : opening.has(x.id) ? " soulsea__row--opening" : ""), dataset: { id: x.id } }, head);
  if (!open) return out;

  const detail = h("div", { class: "soulsea__detail" });
  if (x.sheet) {
    // A list the runes leave out but the story gives (the Curse's seven enchantments, 2573).
    const more = toldLists(x).filter((l) => !x.sheet.sheet.l.some((m) => m.k === l.k));
    detail.append(sheet(more.length ? { ...x.sheet, sheet: { ...x.sheet.sheet, l: [...x.sheet.sheet.l, ...more] } } : x.sheet, x));
  } else {
    // No runes at all: the sheet the story gives instead — the Rank / Class it states
    // ("Mimic had achieved Transcendent status"), its own description, and the names it
    // gives in prose (Slayer's [Pure Soul]), each with the passage explaining it.
    const lists = toldLists(x);
    const stated = x.facts && Object.keys(x.facts).length;
    if (stated || x.told || lists.length) detail.append(sheet({ at: [0], sheet: { f: [], l: lists } }, x));
    else detail.append(h("p", { class: "soulsea__none" }, "No runes shown yet"));
  }
  // Where it came from: the creature, the giver, or what it evolved from.
  // Another item of the Soul Sea (what it evolved from, the Legacy whose relic it is) is a link.
  const before = x.from && stateOf(x.from);
  const via = x.sourceItem && stateOf(x.sourceItem);
  const origin = x.source
    ? via ? itemLink(via, cap(x.source)) : cap(x.source)
    : before && nameOf(before) !== nameOf(x) ? itemLink(before) : null;
  if (origin)
    detail.append(
      h("div", { class: "soulsea__origin" }, h("span", { class: "soulsea__k" }, x.source ? "Obtained from" : "Evolved from"), h("span", { class: "soulsea__origin-v" }, origin))
    );
  const when = gone ? `${HOW[x.how] || "Lost"} in chapter ${x.lost}` : `Chapter ${x.since}`;
  detail.append(h("p", { class: "soulsea__when-note" }, when));
  out.append(detail);
  return out;
}

// ---- rune sheets (read by lib/rune-sheet.js; laid out here) ----------------------
const ORDINAL = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5, Seventh: 6 };

// A reference to another item of the Soul Sea: tapping it opens that item. Only
// what is an item of its own is linked — an Aspect's Abilities, a Legacy's Relics —
// never a Shadow's attribute that happens to share a name with one of Sunny's.
function itemLink(other, text = nameOf(other)) {
  return h("button", { class: "soulsea__link", type: "button", onclick: (e) => (e.stopPropagation(), focusItem(other)) }, text);
}
const LINKABLE = new Set(["aspect", "legacy", "relic", "ability", "flaw"]);
const itemNamed = (name, self) => Object.values(current).find((o) => o !== self && LINKABLE.has(o.kind) && o.name === name);

/**
 * An item's rune sheet, as the build read it (see build.mjs): facts `f`, the item's
 * description `d`, lists `l` of names each with its description, leftovers `o`.
 * A description is a list of paragraph references; `texts` holds what the reader's
 * copy has for them.
 */
function buildSheet(e, texts, x) {
  const sh = e.sheet;
  const box = h("div", { class: "soulsea__sheet" });
  const relics = data.entries[x.id]?.relics;
  // What the book has said since the last rune sheet ("now a Transcendent Devil") wins.
  // Rank before Class, however the story told them.
  const stated = x.facts || {};
  const order = (k) => ["Rank", "Class"].indexOf(k) + 1 || 3;
  // A Rank the story gives since the sheet makes its fragment count one of the old
  // Rank's (Nightmare, Transcendent at 1661): it goes, as with an evolution.
  const newRank = "Rank" in stated && sh.f.some(([k, v]) => k === "Rank" && v !== stated.Rank);
  const facts = sh.f
    .filter(([k]) => !(newRank && k === "Fragments"))
    .map(([k, v]) => [k, k in stated ? cap(stated[k]) : v])
    .concat(Object.entries(stated).map(([k, v]) => [k, cap(v)]).filter(([k]) => !sh.f.some(([j]) => j === k)).sort(([a], [b]) => order(a) - order(b)));
  if (facts.length)
    box.append(
      h(
        "div",
        { class: "soulsea__facts" },
        facts.map(([label, value]) => {
          // "Second Relic: Claimed" → and which item it was; "Innate Ability: Shadow Bond" → that ability.
          // A relic Sunny holds (or held) is claimed, even if this sheet predates the claim ("[Claim]").
          const relic = relics && /Relic$/.test(label) && current[relics[ORDINAL[label.split(" ")[0]]]];
          const other = relic || itemNamed(value, x);
          return h(
            "div",
            { class: "soulsea__fact" },
            h("span", { class: "soulsea__fact-k" }, label),
            h("span", { class: "soulsea__fact-v" }, relic ? itemLink(relic) : other ? itemLink(other, value) : value)
          );
        })
      )
    );
  const prose = (text, cls) => cap(text).split(/\n\n+/).map((t) => h("p", { class: cls }, t));
  const explained = toldFor(x);
  // The names this item lists, so a story passage's misscanned brackets read right.
  const names = [x.name, ...[...sh.l, ...toldLists(x)].flatMap((l) => l.n.map((n) => n.n)), ...(sh.o || []).map((n) => n.n)].filter(Boolean);
  // What the story says, where the runes say nothing ("In the story").
  const story = (e) => {
    // All of it or nothing: half a passage (a rewritten copy matching one line) misleads.
    const ps = e.paras.map((r) => texts.get(refKey(e, r)));
    return ps.every((t) => t != null)
      ? [h("span", { class: "soulsea__told-k" }, "In the story"), ...ps.map((t) => h("p", { class: "soulsea__note-text" }, tidyStory(t, names)))]
      : [h("p", { class: "soulsea__none" }, "Not in your copy of the book")];
  };
  // A description the reader's copy doesn't have (another edition, a missing volume) says so.
  const desc = (d, cls) => {
    const parts = d.map((r) => ({ ...r, t: texts.get(refKey(e, r)) }));
    return parts.every((r) => r.t != null) ? prose(descText(parts), cls) : [h("p", { class: "soulsea__none" }, "Not in your copy of the book")];
  };
  if (sh.d) box.append(...desc(sh.d, "soulsea__epigraph"));
  else if (x.told) box.append(...story(x.told));
  else if (sh.f.length || sh.l.length) box.append(h("p", { class: "soulsea__none" }, "No description yet"));
  // Under each list ("Enchantments"), every name in the book's order, with its
  // description when the book gives one; a name that is an item of its own (an
  // Aspect's Abilities) links to it instead.
  const note = (n) => {
    const other = !n.d && itemNamed(n.n, x);
    const tf = !n.d && n.n && explained[n.n.toLowerCase()];
    return h(
      "div",
      { class: "soulsea__note-block" },
      n.n ? h("div", { class: "soulsea__note-title" }, other ? itemLink(other) : n.n) : null,
      n.d ? desc(n.d, "soulsea__note-text") : other ? null : tf ? story(tf) : h("p", { class: "soulsea__none" }, "No description yet")
    );
  };
  for (const l of sh.l) box.append(h("div", { class: "soulsea__list-row" }, h("span", { class: "soulsea__k" }, l.k), l.n.map(note)));
  for (const n of sh.o || []) box.append(note(n));
  return box;
}

// Passages explaining listed names, the item's own and those of what it evolved from
// (Onyx Shell's [Mantle] is Marble Shell's), by lower-case name.
function toldFor(x) {
  const out = {};
  for (let y = x, n = 0; y && n < 20; y = y.from && stateOf(y.from), n++) for (const [k, e] of Object.entries(y.toldFor || {})) out[k] ??= e;
  return out;
}

// No runes in the book: what the item holds, as the story names it — the names its
// description passage gives ("[Sonorous], [Silenced]…"), then those named in prose
// under a list ("list": "Attributes"), whose passage explains them.
function toldLists(x) {
  const lists = Object.entries(x.told?.names || {}).map(([k, names]) => ({ k, n: names.map((n) => ({ n })) }));
  for (const e of Object.values(x.toldFor || {})) {
    if (!e.list) continue;
    let l = lists.find((l) => l.k === e.list);
    if (!l) lists.push((l = { k: e.list, n: [] }));
    if (!l.n.some((n) => n.n.toLowerCase() === e.for.toLowerCase())) l.n.push({ n: e.for });
  }
  return lists;
}

// Resolved paragraphs, so a re-render (expanding another row) draws instantly.
// A reference is { p, fp, g, ch? } (see build.mjs); a sheet's are all its descriptions'.
const textCache = new Map();
// A proofreading decision (or the switch) can swap a chapter for the real one: read them again.
onProofChange(() => (chapterParas.clear(), textCache.clear()));
const refKey = (e, r) => `${r.ch ?? e.at[0]}:${r.p}:${r.fp}`;
const refsOf = (e) =>
  e.sheet ? [e.sheet.d, ...e.sheet.l.flatMap((l) => l.n.map((n) => n.d)), ...(e.sheet.o || []).map((n) => n.d)].filter(Boolean).flat() : e.paras || [];
function load(evs) {
  const refs = evs.flatMap((e) => refsOf(e).map((r) => [e, r]));
  const out = () => new Map(refs.map(([e, r]) => [refKey(e, r), textCache.get(refKey(e, r))]));
  if (refs.every(([e, r]) => textCache.has(refKey(e, r)))) return out();
  return Promise.all(refs.map(([e, r]) => paragraph(r.ch ?? e.at[0], r.p, r.fp, r.g).then((t) => textCache.set(refKey(e, r), t)))).then(out);
}

// Paragraphs come from the reader's own epubs: the same text or, after a small
// edit, nearly the same — never a stand-in.
function whenLoaded(evs, draw) {
  const box = h("div", { class: "soulsea__loadbox" });
  const done = (texts) => {
    box.replaceChildren(draw(texts));
  };
  const got = load(evs);
  if (got instanceof Map) done(got);
  else {
    box.append(h("p", { class: "soulsea__empty" }, "…"));
    got.then(done);
  }
  return box;
}

/** The passages an item's sheet is made of. */
const textsOf = (x) => [x.sheet, x.told, ...Object.values(toldFor(x))].filter(Boolean);
const sheet = (e, x) => whenLoaded(textsOf(x), (texts) => buildSheet(e, texts, x));
