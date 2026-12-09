// =========================================================================
// LIBRARY (home) — the root screen: the Continue card, the cover shelf of books
// and series, and the multi-select-into-a-series mode. Tapping a book cover
// opens its info page; tapping a series tile opens the series info page.
// =========================================================================
import { el, h, svg, ICON, coverNode, progressBar, attachLongPress } from "./dom.js";
import { books, series, progressMap, ui, bookById, saveUi, deleteBook } from "./state.js";
import { normalize, toRoman, stripVolume, longestCommonName } from "./lib/text.js";
import { chapterCount } from "./lib/chapters.js";
import { formatAdded } from "./lib/format.js";
import {
  displayTitle, seriesVolumes, seriesPercent, currentVolume, bookPercent,
  continueSubtitle, continueTarget, overrideOf, scopeVolumes, furthestLink,
} from "./reading.js";
import { FURTHEST_KEY, furthestValue, openFurthest } from "./furthest.js";
import { openBook } from "./reader.js";
import { openInfo } from "./router.js";
import { openInfoMenu, infoModel } from "./info.js";
import { weekStrip } from "./statsview.js";
import { statsOn } from "./lib/features.js";
import { pickFiles, openDevSeedMenu, groupIntoSeries } from "./import.js";
import { chooseBackupFile } from "./restore.js";
import { cloudServices, preloadGoogle } from "./cloud.js";
import { restoreFromCloud } from "./settings.js";
import { showNameSheet, showConfirmSheet, showActionSheet } from "./sheets.js";

let libFilter = "";
export const setLibFilter = (v) => { libFilter = v; };

// One entry per shelf tile: a standalone book or a whole series.
function shelfItems() {
  const items = [
    ...series.map((s) => ({ type: "series", series: s, title: s.name, activity: seriesActivity(s) })),
    ...books.filter((b) => !b.seriesId).map((b) => ({ type: "book", book: b, title: displayTitle(b), activity: bookActivity(b) })),
  ];
  if (ui.sort === "title") items.sort((a, b) => a.title.localeCompare(b.title));
  else items.sort((a, b) => b.activity - a.activity);
  if (libFilter) {
    const q = libFilter.toLowerCase();
    return items.filter((it) => it.title.toLowerCase().includes(q));
  }
  return items;
}
const bookActivity = (b) => progressMap[b.id]?.updatedAt || b.addedAt || 0;
const seriesActivity = (s) => Math.max(0, ...seriesVolumes(s).map(bookActivity));

export function renderLibrary() {
  const body = el.libBody;
  body.innerHTML = "";

  if (!books.length) {
    body.append(emptyState());
    return;
  }

  // Continue section.
  const cont = continueTarget();
  if (cont && !libFilter) body.append(continueSection(cont));
  // This week's reading, the way into the overall stats: open (no card) under
  // the Continue card, so Continue stays the page's only raised card.
  const strip = libFilter || !statsOn(ui.stats) ? null : weekStrip();
  if (strip) body.append(h("section", { class: "lib-section lib-section--strip" }, strip));

  // All books.
  const items = shelfItems();
  const section = h("section", { class: "lib-section lib-section--grid" });
  const head = h(
    "div",
    { class: "lib-section__head" },
    h("span", { class: "lib-label" }, `All books · ${items.length}`),
    h(
      "button",
      {
        class: "sort-btn",
        "aria-haspopup": "dialog",
        "aria-label": `Sort by ${ui.sort === "title" ? "title" : "recent"}`,
        onclick: (e) => openSortMenu(e.currentTarget),
      },
      ui.sort === "title" ? "Title" : "Recent",
      svg('<svg viewBox="0 0 24 24" width="13" height="13" style="margin-left:2px"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>')
    )
  );
  section.append(head);

  // Title-collision cue (11c): when two or more shelf entries share a title,
  // each colliding tile is disambiguated with a numeral and a meta prefix. This
  // is derived from the current shelf, never stored on the book.
  const titleCounts = new Map();
  for (const it of items) {
    const k = normalize(it.title);
    titleCounts.set(k, (titleCounts.get(k) || 0) + 1);
  }
  const collides = (title) => (titleCounts.get(normalize(title)) || 0) > 1;
  // Under Recent sort, hold colliding entries adjacent so duplicates read as a
  // run rather than scattered look-alikes. Title sort already groups them.
  let ordered = items;
  if (ui.sort !== "title") {
    const out = [];
    const done = new Set();
    for (const it of items) {
      const k = normalize(it.title);
      if (done.has(k)) continue;
      done.add(k);
      out.push(it);
      if ((titleCounts.get(k) || 0) > 1) {
        for (const other of items) if (other !== it && normalize(other.title) === k) out.push(other);
      }
    }
    ordered = out;
  }

  const grid = h("div", { class: "grid" });
  for (const it of ordered) grid.append(it.type === "series" ? seriesTile(it.series) : bookTile(it.book, collides(it.title)));
  grid.append(importTile());
  section.append(grid);
  body.append(section);
}

function continueSection(book) {
  // Wide screens have room to say more: the author, the percentage beside the
  // bar, and an explicit Continue button (all hidden on the phone card).
  const pct = bookPercent(book);
  const author = overrideOf(book, "author") || book.author;
  const card = h(
    "button",
    { class: "continue-card", onclick: () => openBook(book.id) },
    coverNode(book, "continue-card__cover"),
    h(
      "div",
      { class: "continue-card__text" },
      h("div", { class: "continue-card__title" }, displayTitle(book)),
      author ? h("div", { class: "continue-card__author wide-only" }, author) : null,
      h("div", { class: "continue-card__sub" }, continueSubtitle(book)),
      h(
        "div",
        { class: "continue-card__progress" },
        progressBar(pct, "card"),
        h("span", { class: "continue-card__pct wide-only" }, `${pct} %`)
      )
    ),
    h("span", { class: "continue-card__cta wide-only" }, "Continue")
  );
  // Re-reading (or peeking back): a details row at the foot of the card —
  // "Furthest read · Vol. 10 · ch. 2680 ›" — leads back to the furthest
  // chapter you'd reached.
  const f = furthestLink(scopeVolumes(book), book);
  const back =
    f &&
    h(
      "button",
      { class: "continue-card__furthest", onclick: () => openFurthest(f) },
      h("span", { class: "continue-card__furthest-k" }, FURTHEST_KEY),
      h("span", { class: "continue-card__furthest-v" }, furthestValue(f)),
      h("span", { class: "continue-card__furthest-chev" }, svg(ICON.chevron))
    );
  return h(
    "section",
    { class: "lib-section lib-section--continue" },
    h("div", { class: "lib-label" }, "Continue"),
    back ? h("div", { class: "continue-group" }, card, back) : card
  );
}

function bookTile(book, collides = false) {
  const selecting = !!selection;
  const selected = selecting && selection.has(book.id);
  const cover = coverNode(book, "tile__cover");
  cover.append(progressBar(bookPercent(book), "cover"));
  // Collision cue: an OUTLINED roman-numeral pill, deliberately distinct from
  // the filled series volume-count badge, so the two are never confused.
  const numeral = collides && book.volumeIndex ? toRoman(book.volumeIndex) : null;
  if (numeral) cover.append(h("span", { class: "vol-pill" }, numeral));
  if (selected) cover.append(h("span", { class: "tile__check" }, "✓"));
  // Pointer-only (hidden on touch, see .hover-ctl): a select ring on hover —
  // the computer's way into the long-press's multi-select.
  else cover.append(hoverCtl("tile__pick", selecting ? "Select" : "Select to group or delete", () => {
    if (selection) toggleSelect(book.id);
    else enterSelection(book.id);
  }));
  // Meta line (11c): how much is in the thing, never where you are. A colliding
  // look-alike also gets a disambiguating prefix — its volume number, or the
  // added date when the number can't be resolved.
  const n = chapterCount(book);
  const chText = `${n.toLocaleString()} chapter${n === 1 ? "" : "s"}`;
  let meta;
  if (collides) {
    const prefix = book.volumeIndex
      ? `Vol. ${book.volumeIndex} · `
      : formatAdded(book.addedAt)
        ? `Added ${formatAdded(book.addedAt)} · `
        : "";
    meta = h("div", { class: "tile__meta" }, prefix ? h("span", { class: "tile__meta-vol" }, prefix) : null, chText);
  } else {
    meta = h("div", { class: "tile__meta" }, chText);
  }
  const tile = h(
    "div",
    { class: "tile" + (selecting ? " tile--selectable" : "") + (selected ? " tile--selected" : ""), dataset: { bookId: book.id } },
    cover,
    h("div", { class: "tile__title" }, displayTitle(book)),
    meta
  );
  attachTileGestures(tile, book);
  return tile;
}

function seriesTile(s) {
  const cur = currentVolume(s);
  const cover = coverNode(cur, "tile__cover");
  cover.append(h("span", { class: "vol-badge" }, String(s.bookIds.length)));
  cover.append(progressBar(seriesPercent(s), "cover"));
  // Pointer-only ⋯: the same menu a long-press or right-click raises.
  cover.append(hoverCtl("tile__more", "More actions", (btn) => openInfoMenu(infoModel("series", s.id), { anchor: btn }), ICON.more));
  const stack = h("div", { class: "series-stack" }, h("i", { class: "series-stack__l3" }), h("i", { class: "series-stack__l2" }), cover);
  const n = s.bookIds.length;
  const tile = h(
    "div",
    { class: "tile tile--series" },
    stack,
    h("div", { class: "tile__title" }, s.name),
    // Meta line (11c): "N volumes" — how much is in the series, never position.
    h("div", { class: "tile__meta" }, `${n} volume${n === 1 ? "" : "s"}`)
  );
  // Tap opens the series page; long-press (right-click on a computer) raises
  // its actions (edit, series details, delete) without a detour through that
  // page — at the pointer, on a wide screen.
  attachLongPress(tile, {
    canStart: () => !selection,
    onLongPress: (at) => openInfoMenu(infoModel("series", s.id), { at }),
    onTap: () => { if (!selection) openInfo("series", s.id); },
  });
  return tile;
}

// A small control laid over a cover that only a hovering pointer sees (CSS
// .hover-ctl) — touch keeps its long-press. Its click never reaches the tile.
function hoverCtl(cls, label, onClick, icon = null) {
  const btn = h("button", { class: "hover-ctl " + cls, "aria-label": label, title: label }, icon ? svg(icon) : null);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(btn);
  });
  return btn;
}

function importTile() {
  const tile = h(
    "button",
    { class: "tile tile--import" },
    h(
      "div",
      { class: "import-box" },
      h("span", { class: "import-box__plus" }, "+"),
      h("span", { class: "import-box__label" }, "Import")
    ),
    h(
      "div",
      { class: "tile__meta" },
      h("span", { class: "narrow-only" }, ".epub or PDF from your files"),
      h("span", { class: "wide-only" }, "Click, or drop .epub / PDF files")
    )
  );
  // Tap imports; a long-press is the hidden dev-seed reset.
  attachSeedGesture(tile, pickFiles);
  return tile;
}

// Tap runs `onTap`; a long-press opens the hidden dev menu (seed / clear the
// demo library). Shared by the Import tile and the empty-state Import button so
// it's reachable even with an empty library.
function attachSeedGesture(node, onTap) {
  attachLongPress(node, { canStart: () => !selection, onLongPress: openDevSeedMenu, onTap });
}

function emptyState() {
  const cta = h("button", { class: "empty__cta" }, "+ Import an .epub or PDF");
  // Tap imports; long-press seeds the demo library (dev-only).
  attachSeedGesture(cta, pickFiles);
  return h(
    "div",
    { class: "empty" },
    h("div", { class: "empty__book" }),
    h("div", { class: "empty__title" }, "No books yet"),
    h(
      "p",
      { class: "empty__lead" },
      "Add an .epub (or a PDF) from your files and it stays on this device — covers, chapters and your place in it."
    ),
    cta,
    h("p", { class: "empty__hint wide-only" }, "Or drop .epub or PDF files anywhere in this window."),
    h(
      "p",
      { class: "empty__restore" },
      "New phone? ",
      h("button", { class: "empty__restore-btn", type: "button", "data-key": "empty:restore", onclick: (e) => restoreMenu(e.currentTarget) }, "Restore from a backup")
    )
  );
}

// "Restore from a backup": a file — or, in a build that knows a cloud
// service, a choice of a file or the cloud the backups were sent to. Each
// runs inside the tap: the file picker and Google's sign-in window need it.
function restoreMenu(btn) {
  const services = cloudServices();
  if (!services.length) return chooseBackupFile();
  if (services.some((c) => c.id === "gdrive") && navigator.onLine !== false) preloadGoogle().catch(() => {});
  showActionSheet(
    [
      { label: "A backup file", now: true, onClick: chooseBackupFile },
      ...services.map((c) => ({ label: c.label, now: true, onClick: () => restoreFromCloud(c.id) })),
    ],
    { title: "Restore from", anchor: btn }
  );
}

// The sort picker — the chevron on "Recent ▾" promises a menu, so it opens one
// (a bottom sheet on a phone, a popover under the button on a wide screen)
// listing every order with the current one ticked.
const SORTS = [
  { id: "recent", label: "Recent" },
  { id: "title", label: "Title" },
];
function openSortMenu(anchor) {
  const current = ui.sort === "title" ? "title" : "recent";
  showActionSheet(
    SORTS.map((o) => ({ label: o.label, checked: o.id === current, onClick: () => setSort(o.id) })),
    { anchor, title: "Sort by" }
  );
}
function setSort(id) {
  if (ui.sort === id) return;
  ui.sort = id;
  saveUi();
  renderLibrary();
}

// =========================================================================
// Selection mode — long-press a cover to group covers into a series.
// =========================================================================
let selection = null; // Set of book ids, or null when not selecting
export const isSelecting = () => selection !== null;

function attachTileGestures(tile, book) {
  attachLongPress(tile, {
    canStart: () => !selection, // don't arm a new press while already selecting
    onLongPress: () => enterSelection(book.id),
    // ⌘/Ctrl-click is the computer's way into multi-select, like a long-press.
    onTap: (e) => {
      if (selection) toggleSelect(book.id);
      else if (e.metaKey || e.ctrlKey) enterSelection(book.id);
      else openInfo("book", book.id);
    },
  });
}

function enterSelection(id) {
  selection = new Set([id]);
  document.getElementById("app").classList.add("selecting");
  updateSelectBar();
  renderLibrary();
}
function toggleSelect(id) {
  if (selection.has(id)) selection.delete(id);
  else selection.add(id);
  if (selection.size === 0) return exitSelection();
  updateSelectBar();
  renderLibrary();
}
export function exitSelection() {
  selection = null;
  document.getElementById("app").classList.remove("selecting");
  el.selectBar.hidden = true;
  renderLibrary();
}
function updateSelectBar() {
  el.selectBar.hidden = false;
  el.selectCount.textContent = `${selection.size} selected`;
  el.selectGroup.disabled = selection.size < 2;
}
export async function confirmGrouping() {
  const ids = [...selection];
  if (ids.length < 2) return;
  const titles = ids.map((id) => bookById(id)?.title || "");
  const prefill = longestCommonName(titles) || stripVolume(titles[0]);
  const name = await showNameSheet("Name this series", prefill, "Create series");
  if (name) {
    await groupIntoSeries(ids, name);
    exitSelection();
  }
}

export async function confirmDeleteSelection() {
  const ids = [...selection];
  if (!ids.length) return;
  const many = ids.length > 1;
  const ok = await showConfirmSheet(
    many ? `Delete ${ids.length} books?` : "Delete this book?",
    (many ? "They will be" : "It will be") + " removed from this device — the file and your place in it. This can't be undone.",
    "Delete"
  );
  if (!ok) return;
  for (const id of ids) await deleteBook(id);
  exitSelection(); // re-renders the library
}
