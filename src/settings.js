// =========================================================================
// SETTINGS screen — reached from the Library header. Four tabs under the
// bar: Books (Theme · Text · Page), PDF (page colours, trim, fit, spacing),
// General (app-wide: the screen's keep-awake, text selection, the reading
// stats' beta switch, developer mode) and Storage
// (backups, what Ream takes up on the device, safety copies — no settings). Books and PDF each pin a
// live preview at the top (beside the list on a desktop) while the list
// scrolls; General and Storage are the list alone. Each settings tab ends
// with its own reset to Ream's defaults (General's resets every tab),
// confirmed first.
//
// Everything here is global (one look for every book), kept with the other
// UI prefs: ui.readerPrefs (the page — src/lib/reader-prefs.js builds its
// CSS), ui.pdfPages (the PDF page colours, the same setting as the reader
// drawer's "Dark pages" switch), ui.pdfView (how PDF pages are laid out —
// src/pdf.js), ui.keepAwake (src/device.js), ui.textSelect
// (src/readerprefs.js), ui.stats and ui.dev (src/lib/features.js). The Storage tab is no setting: it measures every part of what Ream keeps (src/storage.js —
// books, covers, progress, stats, proofreading, settings, the offline app,
// and the browser's own overhead) and reads persistence (src/device.js)
// afresh each time the tab is shown, and offers to ask for persistence when
// it isn't granted.
//
// The Books preview renders exactly like the reader: a sample passage in an
// iframe styled with the real reader-theme.css plus the settings' generated
// CSS, at real size. The reader sizes its text up from 768px of *window*
// width; the preview pane can be narrower than the window, so its copy of the
// CSS has that one media query pinned to whatever the reader would use now.
// The PDF preview is the reader's own PDF renderer (src/pdf.js, loaded when
// the tab is first shown) drawing a two-page sample PDF typeset in code
// (src/lib/sample-pdf.js), at the boundary between its pages.
// =========================================================================
import { el, h } from "./dom.js";
import { ui, saveUi, books } from "./state.js";
import { go, overlayOpen } from "./router.js";
import {
  READER_SETTINGS, THEMES, FONTS, SIZES, SPACINGS, PALETTES, AWAKE, DEFAULT_AWAKE, PDF_GAPS, textSelectOn,
  normalizePrefs, normalizeAwake, normalizePdfView, isDefault, isDefaultPdfView, stepSize, prefsCss, themeCss,
} from "./lib/reader-prefs.js";
import { statsOn, statsVersion, devOn } from "./lib/features.js";
import { PDF_CHAPTERS_VERSION } from "./lib/pdf.js";
import { makeSamplePdf } from "./lib/sample-pdf.js";
import { markSvg, MARK_W, MARK_H } from "./lib/ream-mark.js";
import { showConfirmSheet, showNoticeSheet, showActionSheet } from "./sheets.js";
import { storagePersisted, requestPersistentStorage } from "./device.js";
import { measureStorage } from "./storage.js";
import { largestBooks, partShares } from "./lib/storage.js";
import { formatBytes } from "./lib/format.js";
import {
  KIND, saveMethod, saveWhere, pickSaveTarget, makeBackup, deliverBackup, loadPlaces, rememberedPlace, isRememberedPlace, recordBackup,
  listSnapshots, restoreSnapshot, loadLastBackup, lastBackup, backupState, onBackupChange,
} from "./backup.js";
import { agoLabel } from "./lib/backup.js";
import { chooseBackupFile, backupInput, restoreFromFile } from "./restore.js";
import {
  cloudServices, cloudConnected, loadCloud, onCloudChange, preloadGoogle, connectCloud, disconnectCloud, readyCloud,
  uploadToCloud, listCloudBackups, downloadFromCloud,
} from "./cloud.js";
import { backupKindOf, KEEP_IN_CLOUD } from "./lib/cloud.js";
import { READER_THEME_CSS, readerPrefs, pdfThemed, pdfColors, pdfView, restyleReader } from "./readerprefs.js";

const THEME_LABEL = { dark: "Dark", sepia: "Sepia", light: "Light", black: "Black" };
const WEIGHT_LABEL = [["light", "Light", 300], ["regular", "Regular", 400], ["bold", "Bold", 600]];
const SPACING_LABEL = { compact: "Compact", normal: "Normal", relaxed: "Relaxed" };
const SPACING_GAP = { compact: 4, normal: 5.5, relaxed: 7 };
const WIDTH_LABEL = [["narrow", "Narrow", 8], ["normal", "Normal", 12], ["wide", "Wide", 16]];
const AWAKE_LABEL = { 2: "2 min", 5: "5 min", 10: "10 min", always: "Always" };
const GAP_LABEL = { none: "None", small: "Small", large: "Large" };
const GAP_ICON = { none: 0, small: 2, large: 5 };

// The tabs, in order. The last one shown is kept for the session (a trip to a
// PDF and back finds the PDF tab still open); a fresh session opens on Books.
const TABS = [
  { id: "books", label: "Books" },
  { id: "pdf", label: "PDF" },
  { id: "general", label: "General" },
  { id: "storage", label: "Storage" },
];
const TAB_KEY = "ream.settingsTab";
let tab = (() => {
  try {
    const t = sessionStorage.getItem(TAB_KEY);
    return TABS.some((x) => x.id === t) ? t : "books";
  } catch {
    return "books";
  }
})();

// Frankenstein (1818), the opening of Chapter 1 — public domain, the same text
// as the dev-seed copy (public/seed/frankenstein.epub).
const SAMPLE = [
  "I am by birth a Genevese, and my family is one of the most distinguished of that republic. My ancestors had been for many years counsellors and syndics, and my father had filled several public situations with honour and reputation. He was respected by all who knew him for his integrity and indefatigable attention to public business. He passed his younger days perpetually occupied by the affairs of his country; a variety of circumstances had prevented his marrying early, nor was it until the decline of life that he became a husband and the father of a family.",
  "As the circumstances of his marriage illustrate his character, I cannot refrain from relating them. One of his most intimate friends was a merchant who, from a flourishing state, fell, through numerous mischances, into poverty. This man, whose name was Beaufort, was of a proud and unbending disposition and could not bear to live in poverty and oblivion in the same country where he had formerly been distinguished for his rank and magnificence.",
  "Beaufort had taken effectual measures to conceal himself, and it was ten months before my father discovered his abode. Overjoyed at this discovery, he hastened to the house, which was situated in a mean street near the Reuss. But when he entered, misery and despair alone welcomed him.",
  "His daughter attended him with the greatest tenderness, but she saw with despair that their little fund was rapidly decreasing and that there was no other prospect of support. But Caroline Beaufort possessed a mind of an uncommon mould, and her courage rose to support her in her adversity.",
];
// …and how it runs on (the PDF preview's second page).
const SAMPLE_MORE = [
  "She procured plain work; she plaited straw and by various means contrived to earn a pittance scarcely sufficient to support life. Several months passed in this manner. Her father grew worse; her time was more entirely occupied in attending him; her means of subsistence decreased; and in the tenth month her father died in her arms, leaving her an orphan and a beggar.",
  "This last blow overcame her, and she knelt by Beaufort's coffin weeping bitterly, when my father entered the chamber. He came like a protecting spirit to the poor girl, who committed herself to his care; and after the interment of his friend he conducted her to Geneva and placed her under the protection of a relation. Two years after this event Caroline became his wife.",
];
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
// The chapter, then the reader's own end-of-chapter card (reader.js builds
// the same markup), so the theme's card colours show too.
const PREVIEW_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style id="webnovel-theme"></style><style id="ream-reader-prefs"></style></head><body><h2>Chapter 1</h2>${SAMPLE.map((p) => `<p>${esc(p)}</p>`).join("")}<div class="chapter-end"><div class="chapter-end__label"><span class="chapter-end__label-text">End of chapter 1</span></div><div class="cn-card" role="presentation"><div class="cn-card__body"><div class="cn-card__kicker">Next chapter</div><div class="cn-card__main"><span class="cn-card__num">2</span><span class="cn-card__title">Chapter 2</span></div></div><span class="cn-card__chev">›</span></div></div></body></html>`;

// The reader's own size step (reader-theme.css), which the preview mirrors.
const READER_WIDE = matchMedia("(min-width: 768px)");

// ---- State ----------------------------------------------------------------
const awake = () => normalizeAwake(ui.keepAwake);
const selectOn = () => textSelectOn(ui.textSelect);
const statsShown = () => statsOn(ui.stats);
const devShown = () => devOn(ui.dev);
const generalDefault = () => awake() === DEFAULT_AWAKE && selectOn() && !statsShown() && !devShown();
const allDefault = () => isDefault(readerPrefs()) && !pdfThemed() && isDefaultPdfView(pdfView()) && generalDefault();

function setPrefs(change) {
  const next = normalizePrefs({ ...readerPrefs(), ...change });
  ui.readerPrefs = isDefault(next) ? undefined : next;
  changed();
}
function setUi(key, value) {
  ui[key] = value;
  changed();
}
function setPdfView(change) {
  const next = normalizePdfView({ ...pdfView(), ...change });
  ui.pdfView = isDefaultPdfView(next) ? undefined : next;
  changed();
}
// Each tab's stored settings, and whether it is at Ream's defaults.
const TAB_KEYS = { books: ["readerPrefs"], pdf: ["pdfPages", "pdfView"], general: ["keepAwake", "textSelect", "stats", "dev"] };
const tabIsDefault = {
  books: () => isDefault(readerPrefs()),
  pdf: () => !pdfThemed() && isDefaultPdfView(pdfView()),
  general: () => generalDefault(),
};
// Resetting: each tab's list ends with its own "Reset … to Ream defaults"
// (General's resets everything — it is the app-wide tab), confirmed first.
const RESETS = {
  books: {
    label: "Reset Books to Ream defaults",
    title: "Reset Books settings?",
    body: "Theme, typeface, size, weight, spacing and page layout go back to Ream’s defaults.",
    keys: TAB_KEYS.books,
    isDefault: () => tabIsDefault.books(),
  },
  pdf: {
    label: "Reset PDF to Ream defaults",
    title: "Reset PDF settings?",
    body: "Page colours, trimming, fit and page spacing go back to Ream’s defaults.",
    keys: TAB_KEYS.pdf,
    isDefault: () => tabIsDefault.pdf(),
  },
  general: {
    label: "Reset all settings to Ream defaults",
    title: "Reset all settings?",
    body: "Everything in Books, PDF and General goes back to Ream’s defaults. Storage is left as it is.",
    keys: Object.values(TAB_KEYS).flat(),
    isDefault: () => allDefault(),
  },
};
async function askReset(r) {
  if (!(await showConfirmSheet(r.title, r.body, "Reset"))) return;
  for (const k of r.keys) ui[k] = undefined;
  changed();
}
function changed() {
  saveUi();
  restyleReader(); // a no-op unless a book is open
  paintPreview();
  paintPdfPreview();
  renderList();
}

// ---- Entry ----------------------------------------------------------------
export function mountSettingsButton() {
  el.libSettings.hidden = !READER_SETTINGS;
  el.libSettings.addEventListener("click", () => go({ route: "settings" }));
  el.backupNote.addEventListener("click", () => openSettingsTab("storage"));
  loadLastBackup().then(refreshBackupNote);
  onBackupChange(refreshBackupNote);
  loadCloud();
  onCloudChange(() => tab === "storage" && renderList());
}

/** Open Settings on one of its tabs. */
export function openSettingsTab(id) {
  if (TABS.some((t) => t.id === id)) {
    tab = id;
    try {
      sessionStorage.setItem(TAB_KEY, id);
    } catch {
      /* private mode */
    }
  }
  go({ route: "settings" });
}

// The Library footer's reminder: shown while a backup is due — none yet, books
// in no backup, a lot read since, or two weeks and some reading since
// (src/lib/backup.js backupStatus). It opens Storage.
export function refreshBackupNote() {
  const st = backupState();
  const due = READER_SETTINGS && st.due;
  el.backupNote.hidden = !due;
  if (!due) return;
  const [msg, cta] = dueLine(st);
  el.backupNoteText.textContent = msg;
  el.backupNoteCta.textContent = cta;
}

// ---- Screen ---------------------------------------------------------------
let frame = null;
let list = null;
let body = null;
let tabBtns = null;
let pdfHost = null;

/** Draw the Settings screen (the router, on entering the route). */
export function renderSettings() {
  if (!READER_SETTINGS) return go({ route: "library" });
  loadFaces();
  const root = el.settingsScreen;
  if (!frame) {
    frame = h("iframe", {
      class: "set-preview__frame",
      title: "Preview",
      // Styled from here (same origin); never scripted.
      sandbox: "allow-same-origin",
      tabindex: "-1",
    });
    frame.addEventListener("load", paintPreview);
    frame.srcdoc = PREVIEW_HTML;
    READER_WIDE.addEventListener("change", paintPreview);
    list = h("div", { class: "set-list" });
    tabBtns = TABS.map((t) =>
      h(
        "button",
        {
          class: "set-tab",
          type: "button",
          role: "tab",
          id: `set-tab-${t.id}`,
          "aria-controls": "set-panel",
          "data-tab": t.id,
          onclick: () => showTab(t.id),
        },
        t.label
      )
    );
    pdfHost = h("div", { class: "set-pdf-host", id: "set-pdf-host" });
    root.append(
      h(
        "div",
        { class: "set-bar" },
        h("button", { class: "sbar__icon", type: "button", "aria-label": "Back", onclick: () => go({ route: "library" }) },
          h("span", {
            "aria-hidden": "true",
            html: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
          })
        ),
        h("h1", { class: "set-bar__title" }, "Settings"),
        h("div", { class: "set-bar__end" })
      ),
      h(
        "div",
        { class: "set-tabs-wrap" },
        h("div", { class: "set-tabs", role: "tablist", "aria-label": "Settings", onkeydown: tabKeys }, tabBtns)
      ),
      (body = h(
        "div",
        { class: "set-body", id: "set-panel", role: "tabpanel" },
        // The page sits on the screen as an object of its own — a card on a
        // darker ground, tagged, fading out where the text runs on — so it
        // never reads as part of the list.
        h(
          "div",
          { class: "set-preview set-preview--books", "aria-label": "Preview of the page" },
          h(
            "div",
            { class: "set-preview__page" },
            frame,
            h("span", { class: "set-preview__fade", "aria-hidden": "true" }),
            h("span", { class: "set-preview__tag", "aria-hidden": "true" }, "Preview")
          )
        ),
        // A PDF's pages, drawn by the reader's own renderer, on the reader's
        // surround (dark for pages as printed, else the theme's page).
        h(
          "div",
          { class: "set-preview set-preview--pdf", "aria-label": "Preview of a PDF" },
          h(
            "div",
            { class: "set-preview__page" },
            // No "Preview" tag here: trimmed pages run to the card's edge, so
            // it would sit on the text — and the page gap already says "pages".
            pdfHost
          )
        ),
        list
      ))
    );
  }
  showTab(tab, { focus: false });
}

// ---- Tabs -----------------------------------------------------------------
function showTab(id, { focus = true } = {}) {
  const changedTab = id !== tab;
  tab = id;
  try {
    sessionStorage.setItem(TAB_KEY, id);
  } catch {
    /* private mode: kept for this visit only */
  }
  for (const b of tabBtns) {
    const on = b.dataset.tab === id;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    b.classList.toggle("is-on", on);
    if (on && focus && changedTab) b.focus();
  }
  body.dataset.tab = id;
  body.setAttribute("aria-labelledby", `set-tab-${id}`);
  paintPreview();
  if (id === "pdf") mountPdfPreview();
  if (id === "storage") {
    refreshStorage();
    refreshSnapshots();
    // Where the last backups were saved (file handles: read only here and in
    // the tap — never at launch).
    loadPlaces().catch(() => {});
    // Google's sign-in window must open inside a tap: have its script ready.
    if (cloudServices().some((c) => c.id === "gdrive") && navigator.onLine !== false) preloadGoogle().catch(() => {});
  }
  renderList();
  list.scrollTop = 0;
}
// Arrow keys move along the tabs (and show each), Home / End to the ends.
function tabKeys(e) {
  const i = TABS.findIndex((t) => t.id === tab);
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
  if (to == null) return;
  e.preventDefault();
  showTab(TABS[(to + TABS.length) % TABS.length].id);
}

// ---- The PDF preview --------------------------------------------------------
// Two book pages (Chapter 1 of the sample, run on), opened by the reader's
// PDF renderer the first time the tab shows. It isn't a page to read — the
// view holds still at the boundary between the pages, where the colours,
// the trim, the fit and the space between pages all show.
let pdfPv = null; // the rendition, once open
let pdfOpening = null;
function mountPdfPreview() {
  pdfOpening ||= (async () => {
    try {
      const { openPdfBook } = await import("./pdf.js");
      const bytes = makeSamplePdf({ title: "Frankenstein", head: "FRANKENSTEIN", chapter: "Chapter 1", paragraphs: [...SAMPLE, ...SAMPLE_MORE] });
      const book = await openPdfBook(bytes.buffer, {
        chapters: [{ label: "Chapter 1", href: "p1", depth: 0 }],
        chaptersVersion: PDF_CHAPTERS_VERSION,
      });
      const r = book.renderTo("set-pdf-host", { colors: pdfColors(), view: pdfView() });
      await r.display("p1");
      pdfPv = r;
      paintPdfPreview();
    } catch (err) {
      console.warn("PDF preview:", err);
    }
  })();
  return pdfOpening;
}
let pdfPaint = 0;
function paintPdfPreview() {
  if (!pdfHost) return;
  const shown = pdfThemed() ? readerPrefs().theme : "dark";
  pdfHost.parentElement.style.setProperty("--pv-page", PALETTES[shown].page);
  if (!pdfPv) return;
  const run = ++pdfPaint;
  pdfPv.setPageView({ colors: pdfColors(), view: pdfView() }).then(() => run === pdfPaint && holdPdfPreview());
}
// Fit page: the whole first page, from its top. Fit width: the end of the
// first page and the start of the second, the gap between them mid-window.
function holdPdfPreview() {
  const c = pdfPv?.manager?.container;
  const second = c?.querySelector('.pdf-page[data-page="2"]');
  if (!second) return;
  if (pdfView().fit === "page") c.scrollTop = 0;
  else c.scrollTop = Math.max(0, second.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - c.clientHeight * 0.55);
  c.scrollLeft = 0;
}

// The preview's styles: the reader's own theme and overrides, as the reader
// would inject them now.
function paintPreview() {
  const doc = frame?.contentDocument;
  const theme = doc?.getElementById("webnovel-theme");
  const over = doc?.getElementById("ream-reader-prefs");
  if (!theme || !over) return; // still loading — the load event paints it
  const p = readerPrefs();
  const pin = (css) => css.replaceAll("@media (min-width: 768px)", READER_WIDE.matches ? "@media all" : "@media not all");
  theme.textContent = pin(themeCss(READER_THEME_CSS, p));
  over.textContent = pin(prefsCss(p));
  frame.parentElement.style.setProperty("--pv-page", PALETTES[p.theme].page);
}

// The faces the typeface choices are shown in: the reader theme's own
// @font-face rules, registered once in this document too.
let facesLoaded = false;
function loadFaces() {
  if (facesLoaded) return;
  facesLoaded = true;
  const faces = READER_THEME_CSS.match(/@font-face\s*\{[^}]*\}/g) || [];
  document.head.append(h("style", { id: "ream-reader-faces" }, faces.join("\n")));
}

// The face "System" stands for here, named under it (a sans in the UI's own
// face otherwise reads as a label, not a typeface). Null when unknown.
const SYSTEM_FACE = (() => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod|Macintosh/.test(ua)) return "San Francisco";
  if (/Android|CrOS/.test(ua)) return "Roboto";
  if (/Windows/.test(ua)) return "Segoe UI";
  return null;
})();

// The last row of each tab: back to Ream's defaults, with the Ream mark —
// dimmed while there is nothing to reset.
const MARK_ICON = `<svg class="set-reset__mark" viewBox="0 0 ${MARK_W} ${MARK_H}" width="17" height="16" aria-hidden="true">${markSvg()}</svg>`;
function resetRow() {
  const r = RESETS[tab];
  return h(
    "button",
    { class: "set-reset", type: "button", "data-key": `reset:${tab}`, disabled: r.isDefault(), onclick: () => askReset(r) },
    h("span", { html: MARK_ICON }),
    h("span", null, r.label)
  );
}

// ---- The list -------------------------------------------------------------
function renderList() {
  if (!list) return;
  // Keep the scroll and the keyboard focus across the redraw.
  const scroll = list.scrollTop;
  const focusKey = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  list.replaceChildren(
    h(
      "div",
      { class: "set-content" },
      ...(tab === "pdf" ? pdfSections() : tab === "general" ? generalSections() : tab === "storage" ? storageSections() : bookSections()),
      // Storage holds no settings: nothing to reset.
      RESETS[tab] ? resetRow() : null
    )
  );
  list.scrollTop = scroll;
  if (focusKey) {
    const again = list.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
    (again && !again.disabled ? again : list.querySelector(".set-content"))?.focus?.();
  }
}

// Books: Theme · Text · Page.
function bookSections() {
  const p = readerPrefs();
  const own = p.original;

  const font = FONTS[p.font];
  // A face with no light cut: Light can't be had, and the default Light
  // shows as the Regular it really is.
  const noLight = !own && !font.light;
  const weight = noLight && p.weight === "light" ? "regular" : p.weight;
  return [
    section(
      "Theme",
      h(
        "div",
        { class: "set-themes", role: "radiogroup", "aria-label": "Theme" },
        THEMES.map((t) => {
          const c = PALETTES[t];
          return option(
            { class: "set-theme", key: `theme:${t}`, on: p.theme === t, label: THEME_LABEL[t], pick: () => setPrefs({ theme: t }) },
            h("span", { class: "set-theme__page", style: `background:${c.page};color:${c.heading}`, "aria-hidden": "true" },
              h("span", { class: "set-theme__aa", style: `font-family:${own ? FONTS.noto.stack : font.stack}` }, "Aa"),
              h("span", { class: "set-theme__line", style: `background:${c.text}` }),
              h("span", { class: "set-theme__line set-theme__line--short", style: `background:${c.text}` })
            ),
            h("span", { class: "set-theme__name" }, THEME_LABEL[t])
          );
        })
      )
    ),
    section(
      "Text",
      h(
        "div",
        { class: "set-card" },
        h(
          "div",
          { class: "set-row set-row--stack" + (own ? " is-off" : "") },
          rowHead("Typeface", own ? "Set by the book" : null),
          h(
            "div",
            { class: "set-fonts", role: "radiogroup", "aria-label": "Typeface" },
            Object.entries(FONTS).map(([k, f]) =>
              option(
                { class: "set-font", key: `font:${k}`, on: p.font === k, label: f.label, disabled: own, pick: () => setPrefs({ font: k }) },
                h("span", { style: `font-family:${f.stack}` }, f.label),
                k === "system" && SYSTEM_FACE ? h("span", { class: "set-font__note" }, SYSTEM_FACE) : null
              )
            )
          )
        ),
        h(
          "div",
          { class: "set-row" },
          rowHead("Size"),
          h(
            "div",
            { class: "set-stepper" },
            h("button", {
              class: "set-stepper__btn", type: "button", "aria-label": "Smaller text", "data-key": "size:-",
              disabled: p.size === SIZES[0], onclick: () => setPrefs({ size: stepSize(p.size, -1) }),
            }, h("span", { class: "set-stepper__a set-stepper__a--sm", "aria-hidden": "true" }, "A")),
            h("span", { class: "set-stepper__val", "aria-live": "polite" }, `${p.size} %`),
            h("button", {
              class: "set-stepper__btn", type: "button", "aria-label": "Larger text", "data-key": "size:+",
              disabled: p.size === SIZES.at(-1), onclick: () => setPrefs({ size: stepSize(p.size, 1) }),
            }, h("span", { class: "set-stepper__a set-stepper__a--lg", "aria-hidden": "true" }, "A"))
          )
        ),
        h(
          "div",
          { class: "set-row set-row--stack" },
          rowHead("Weight", noLight ? `${font.label} has no light weight.` : null),
          seg(
            "Weight",
            "weight",
            WEIGHT_LABEL.map(([k, label, w]) => [k, h("span", { style: `font-weight:${w}` }, label), label, noLight && k === "light"]),
            weight,
            (weight) => setPrefs({ weight })
          )
        ),
        h(
          "div",
          { class: "set-row set-row--stack" },
          rowHead("Line spacing"),
          seg(
            "Line spacing",
            "spacing",
            Object.keys(SPACINGS).map((k) => [k, [icon(spacingIcon(SPACING_GAP[k])), SPACING_LABEL[k]], SPACING_LABEL[k]]),
            p.spacing,
            (spacing) => setPrefs({ spacing })
          )
        )
      )
    ),
    section(
      "Page",
      h(
        "div",
        { class: "set-card" },
        h(
          "div",
          { class: "set-row set-row--stack" },
          rowHead("Width"),
          seg("Width", "width", WIDTH_LABEL.map(([k, label, w]) => [k, [icon(widthIcon(w)), label], label]), p.width, (width) => setPrefs({ width }))
        ),
        h(
          "div",
          { class: "set-row set-row--stack" + (own ? " is-off" : "") },
          rowHead("Paragraphs", own ? "Set by the book" : null),
          seg(
            "Paragraphs",
            "paragraphs",
            [
              ["spaced", [icon(paraIcon(false)), "Spaced"], "Spaced"],
              ["indented", [icon(paraIcon(true)), "Indented"], "Indented"],
            ],
            p.paragraphs,
            (paragraphs) => setPrefs({ paragraphs }),
            own
          )
        ),
        toggle("Justify", "justify", p.justify, () => setPrefs({ justify: !p.justify }), { disabled: own, hint: own ? "Set by the book" : null }),
        toggle("Hyphenate", "hyphenate", p.hyphenate, () => setPrefs({ hyphenate: !p.hyphenate })),
        toggle("Keep the book’s own formatting", "original", own, () => setPrefs({ original: !own }), {
          hint: "Its typeface, alignment, indents and spacing. Colours and size still apply.",
        })
      )
    ),
  ];
}

// PDF: the page colours (with the theme they follow, which is the Books
// tab's), then how the pages are laid out.
function pdfSections() {
  const themed = pdfThemed();
  const theme = readerPrefs().theme;
  const v = pdfView();
  return [
    section(
      "Colours",
      h(
        "div",
        { class: "set-card" },
        h(
          "div",
          { class: "set-row set-row--stack" },
          rowHead("Page colours"),
          seg(
            "Page colours",
            "pdf",
            [
              ["original", "As printed", "As printed"],
              ["dark", "Theme colours", "In the theme’s colours"],
            ],
            themed ? "dark" : "original",
            (c) => setUi("pdfPages", c === "dark" ? "dark" : undefined)
          )
        ),
        themed
          ? h(
              "div",
              { class: "set-row set-row--theme" },
              h(
                "span",
                { class: "set-themeline" },
                h("span", { class: "set-themeline__swatch", style: `background:${PALETTES[theme].page}`, "aria-hidden": "true" }),
                h("span", { class: "set-themeline__text" }, "Theme · ", h("b", null, THEME_LABEL[theme]))
              ),
              h("button", { class: "set-link", type: "button", "data-key": "pdf:theme", "aria-label": "Change the theme (Books)", onclick: () => showTab("books") }, "Change")
            )
          : null
      )
    ),
    section(
      "Layout",
      h(
        "div",
        { class: "set-card" },
        toggle("Trim margins", "trim", v.trim, () => setPdfView({ trim: !v.trim }), {
          hint: "Hide each page’s blank margins, so the text fills the width.",
        }),
        h(
          "div",
          { class: "set-row set-row--stack" },
          rowHead("Open at"),
          seg(
            "Open at",
            "fit",
            [
              ["width", [icon(fitIcon(false)), "Fit width"], "Fit width"],
              ["page", [icon(fitIcon(true)), "Fit page"], "Fit page"],
            ],
            v.fit,
            (fit) => setPdfView({ fit })
          )
        ),
        h(
          "div",
          { class: "set-row set-row--stack" },
          rowHead("Space between pages"),
          seg("Space between pages", "gap", Object.keys(PDF_GAPS).map((k) => [k, [icon(gapIcon(GAP_ICON[k])), GAP_LABEL[k]], GAP_LABEL[k]]), v.gap, (gap) => setPdfView({ gap }))
        )
      )
    ),
  ];
}

// ---- Storage ----------------------------------------------------------------
// Measured each time General is shown (src/storage.js): every part of what
// Ream keeps (undefined while it is on its way) and whether the storage is
// persistent (null: the browser can't say). `refused`: we asked and it said no.
const store = { usage: undefined, persisted: null, refused: false };
let measuring = 0;
async function refreshStorage() {
  const run = ++measuring;
  const [usage, persisted] = await Promise.all([
    measureStorage().catch((err) => (console.warn("Storage:", err), null)),
    storagePersisted(),
  ]);
  if (run !== measuring) return;
  Object.assign(store, { usage, persisted });
  if (tab === "storage") renderList();
}
async function askPersist() {
  const ok = await requestPersistentStorage();
  store.persisted = ok || (await storagePersisted()) === true;
  store.refused = !store.persisted;
  if (tab === "storage") renderList();
}
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const size = (n) => formatBytes(n) || "—";

function storageSections() {
  const u = store.usage;
  const loading = u === undefined;
  const groups = u?.groups || [];
  const shares = partShares(groups, u?.used || 0);
  const shown = groups.filter((g) => g.bytes > 0);

  const meter = h(
    "div",
    { class: "set-row set-row--stack set-storage", "data-key": "storage", "aria-busy": String(loading) },
    h(
      "div",
      { class: "set-storage__head" },
      h("span", { class: "set-storage__used", "data-storage": "used" }, loading ? "…" : u ? formatBytes(u.used) || "0 KB" : "—"),
      h(
        "span",
        { class: "set-storage__of", "data-storage": "free" },
        loading ? "Measuring…" : !u ? "Couldn’t be measured" : u.free != null ? `used · ${formatBytes(u.free)} free` : "used"
      )
    ),
    h(
      "div",
      { class: "set-meter", role: "img", "aria-label": shown.map((g) => `${g.label} ${size(g.bytes)}`).join(", ") || "Nothing stored" },
      groups.map((g, i) => (shares[i] ? h("span", { class: `set-meter__seg set-meter__seg--${g.key}`, style: `flex-grow:${shares[i]}` }) : null))
    ),
    shown.length
      ? h(
          "ul",
          { class: "set-legend" },
          shown.map((g) =>
            h(
              "li",
              { class: "set-legend__item", "data-group": g.key },
              h("span", { class: `set-legend__dot set-meter__seg--${g.key}`, "aria-hidden": "true" }),
              h("span", { class: "set-legend__label" }, g.label),
              h("span", { class: "set-legend__size" }, size(g.bytes))
            )
          )
        )
      : null
  );

  // Every part, under its group: the group's total, then each part with what
  // it holds.
  const detail = groups.length
    ? section(
        "What’s stored",
        h(
          "div",
          { class: "set-card set-parts" },
          groups.flatMap((g) => [
            h(
              "div",
              { class: "set-row set-row--group", "data-group": g.key },
              h(
                "div",
                { class: "set-row__head" },
                h(
                  "span",
                  { class: "set-row__label" },
                  h("span", { class: `set-legend__dot set-meter__seg--${g.key}`, "aria-hidden": "true" }),
                  g.label
                ),
                g.hint ? h("span", { class: "set-row__hint" }, g.hint) : null
              ),
              h("span", { class: "set-row__value" }, size(g.bytes))
            ),
            ...g.items.map((i) =>
              h(
                "div",
                { class: "set-row set-row--part", "data-part": i.key },
                rowHead(i.label, i.hint),
                h("span", { class: "set-row__value" }, size(i.bytes))
              )
            ),
          ])
        )
      )
    : null;

  // Persistence: granted, not (with a way to ask), or unknown (no row).
  let keep = null;
  if (store.persisted === true) {
    keep = h(
      "div",
      { class: "set-row", "data-key": "persist" },
      rowHead("Protected from clean-up", "The browser won’t clear your library to free up space."),
      h("span", { class: "set-badge set-badge--ok" }, "On")
    );
  } else if (store.persisted === false) {
    const hint = store.refused
      ? installed()
        ? "The browser declined. It decides by itself, and usually agrees once Ream is used regularly."
        : "The browser declined. It usually agrees once Ream is installed on the home screen."
      : "If the device runs low on space, the browser may clear your library.";
    keep = h(
      "div",
      { class: "set-row", "data-key": "persist" },
      rowHead("Not protected from clean-up", hint),
      h("button", { class: "set-btn", type: "button", "data-key": "persist:ask", onclick: askPersist }, store.refused ? "Try again" : "Protect")
    );
  }

  const largest = largestBooks(books);
  const out = [backupSection(), cloudSection(), restoreSection(), section("Storage", h("div", { class: "set-card" }, meter, keep)), detail];
  if (largest.length > 1) {
    out.push(
      section(
        "Largest books",
        h(
          "div",
          { class: "set-card" },
          largest.map((b) =>
            h(
              "div",
              { class: "set-row set-row--book", "data-book": b.id },
              rowHead(b.title, [b.pdf ? "PDF" : null, b.author || null].filter(Boolean).join(" · ") || null),
              h("span", { class: "set-row__value" }, formatBytes(b.bytes))
            )
          )
        )
      )
    );
  }
  return out;
}

// ---- Backup -----------------------------------------------------------------
// Why a backup is due, and the action, for the Library footer — and the why
// under the status in the Backup card.
const notBacked = (u) => (u.length === 1 ? `“${u[0].title}” isn’t in any backup` : `${u.length} books aren’t in any backup`);
function dueLine(st) {
  if (st.reason === "never") return ["Your books live only on this device", "Back up"];
  if (st.reason === "books") return [notBacked(st.uncovered), "Back up now"];
  if (st.reason === "reading") return [`${st.chapters} chapters read since your last backup`, "Back up now"];
  return [`Last backup ${agoLabel(st.at)}`, "Back up now"];
}
function statusLine(st, latest) {
  if (st.reason === "never") return "Your books and reading live only on this device.";
  if (st.reason === "books") return `${notBacked(st.uncovered)} yet — back up Everything.`;
  if (st.reason === "reading") return `${st.chapters} chapters read since then.`;
  if (st.reason === "time") return "Back up again to keep your latest reading safe.";
  if (!latest) return "Nothing to back up yet.";
  // The size is on the kind's own tile, below.
  const what = latest.kind === KIND.full ? "Everything" : "Reading only";
  return st.chapters ? `${what} · ${st.chapters} ${st.chapters === 1 ? "chapter" : "chapters"} read since` : `${what} · nothing new since`;
}
// Making a backup file (everything, or the reading data alone), restoring one,
// and the safety copies kept on the device — src/backup.js does the work.
// `busy`: { kind, pct } while a backup is made or restored. `ready`: a made
// backup waiting for the tap that opens the share sheet (iPhone / iPad).
// `note`: what just happened, under the card.
const bk = { busy: null, ready: null, note: null, error: false, snapshots: undefined, kind: KIND.full, snapsOpen: false };

async function refreshSnapshots() {
  try {
    bk.snapshots = (await listSnapshots()).map(({ data: _d, local: _l, packed: _p, ...meta }) => meta);
  } catch (err) {
    console.warn("Safety copies:", err);
    bk.snapshots = [];
  }
  if (tab === "storage") renderList();
}

const when = (at) =>
  new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const books_ = (n) => `${n} ${n === 1 ? "book" : "books"}`;

function paintBusy() {
  if (!bk.busy) return;
  const node = list?.querySelector("[data-backup-busy]");
  if (node) node.textContent = busyText();
  const bar = list?.querySelector("[data-backup-bar]");
  if (bar) bar.style.width = `${bk.busy.pct}%`;
  list?.querySelector(".bk-progress")?.setAttribute("aria-valuenow", String(bk.busy.pct));
}
const BUSY = { upload: "Uploading…", download: "Downloading…" };
const busyText = () => (BUSY[bk.busy.phase] || (bk.busy.kind === "restore" ? "Restoring…" : "Preparing…")) + ` ${bk.busy.pct} %`;

function setNote(text, error = false) {
  bk.note = text;
  bk.error = error;
}

// A backup: to the connected cloud — or ask where (picker devices — or go
// over the file saved to last time) inside the tap, then make it, then hand
// it over — or wait for the tap that shares it (iPhone / iPad). `fresh`: ask
// where even so ("Save somewhere else"); `toFile`: a file this once, cloud or not.
async function startBackup(kind, { fresh = false, toFile = false } = {}) {
  if (bk.busy) return;
  const cloud = !toFile && cloudConnected();
  if (cloud) return startCloudBackup(kind, cloud);
  const handle = await pickSaveTarget(kind, { fresh }); // first: it must open inside the tap
  if (handle === null) return;
  bk.busy = { kind, pct: 0 };
  bk.ready = null;
  setNote(null);
  renderList();
  try {
    const file = await makeBackup(kind, {
      onProgress: (f) => {
        bk.busy.pct = Math.min(100, Math.round(f * 100));
        paintBusy();
      },
    });
    bk.busy = null;
    if (!handle && saveMethod() === "share") bk.ready = { kind, file };
    else delivered(await deliverBackup(file, kind, handle), file, handle);
  } catch (err) {
    console.warn("Backup:", err);
    bk.busy = null;
    setNote(`The backup couldn’t be made: ${err?.message || err}`, true);
  }
  renderList();
}
async function startCloudBackup(kind, cloud) {
  try {
    await readyCloud(); // first: Google's window must open inside the tap
  } catch (err) {
    setNote(err?.message || String(err), true);
    renderList();
    return;
  }
  bk.busy = { kind, pct: 0 };
  bk.ready = null;
  setNote(null);
  renderList();
  const step = (from, span) => (f) => {
    bk.busy.pct = Math.min(100, Math.round(from + f * span));
    paintBusy();
  };
  try {
    const file = await makeBackup(kind, { onProgress: step(0, 40) });
    bk.busy.phase = "upload";
    paintBusy();
    await uploadToCloud(file, kind, { onProgress: step(40, 60) });
    await recordBackup(kind, file.size);
    setNote(`Sent to ${cloud.where} · ${formatBytes(file.size)}`);
  } catch (err) {
    console.warn("Cloud backup:", err);
    setNote(`The backup didn’t reach ${cloud.label}: ${err?.message || err}`, true);
  }
  bk.busy = null;
  renderList();
}
async function shareReady() {
  const { kind, file } = bk.ready;
  try {
    const via = await deliverBackup(file, kind);
    if (via) {
      bk.ready = null;
      delivered(via, file);
    }
  } catch (err) {
    setNote(`The backup couldn’t be saved: ${err?.message || err}`, true);
  }
  renderList();
}
function delivered(via, file, handle) {
  const size = formatBytes(file.size) || "";
  if (via === "file" && isRememberedPlace(handle)) setNote(`Saved over “${handle.name}” · ${size}`);
  else if (via === "file") setNote(`Saved as “${handle?.name || file.name}” · ${size}`);
  else if (via === "share") setNote(`Backup handed over · ${size}. Check it reached a safe place.`);
  else if (via === "download") setNote(`Downloaded “${file.name}” · ${size}`);
}

async function restored({ books: n, skipped }) {
  const more = skipped.length
    ? ` ${books_(skipped.length)} couldn’t come back because ${skipped.length === 1 ? "its file isn’t" : "their files aren’t"} in the backup or in your library: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? "…" : ""}. Import ${skipped.length === 1 ? "it" : "them"}, then restore again.`
    : "";
  await showNoticeSheet("Restored", `${books_(n)} and your reading are back.${more} Ream now reloads.`);
  location.reload();
}

async function askRestoreSnapshot(s) {
  if (bk.busy) return;
  const ok = await showConfirmSheet(
    "Go back to this safety copy?",
    `Your reading progress, stats, series, settings and proofreading go back to how they were on ${when(s.at)}. Your books stay. A safety copy of how things are now is taken first, so this can be undone too.`,
    "Go back"
  );
  if (!ok) return;
  bk.busy = { kind: "restore", pct: 0 };
  renderList();
  try {
    await restored(await restoreSnapshot(s.id));
  } catch (err) {
    console.warn("Safety copy restore:", err);
    bk.busy = null;
    renderList();
    await showNoticeSheet("Nothing was changed", err?.message || String(err));
  }
}

// The Backup card: where things stand (a shield, green or amber), what to
// back up (everything, or the reading alone), one button — which becomes a
// progress bar while the file is made, and "Save backup" on iPhone / iPad —
// and a line under it saying where to put the file, or what just happened.
const SHIELD = (mark) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5.5c0 4.2-2.9 7.9-7 9.5-4.1-1.6-7-5.3-7-9.5V6l7-3z"/>${mark}</svg>`;
const SHIELD_OK = SHIELD('<path d="M8.8 12.2l2.2 2.2 4.3-4.6"/>');
const SHIELD_DUE = SHIELD('<path d="M12 8v4.6"/><path d="M12 16h.01"/>');
const CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const CHEVRON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';

function progressBar() {
  return h(
    "div",
    { class: "bk-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(bk.busy.pct) },
    h("div", { class: "bk-progress__track" }, h("div", { class: "bk-progress__fill", "data-backup-bar": "", style: `width:${bk.busy.pct}%` })),
    h("span", { class: "bk-progress__text", "data-backup-busy": "" }, busyText())
  );
}

function backupSection() {
  const { full: lastFull, data: lastData } = lastBackup();
  const st = backupState();
  const { at, due } = st;
  // What each kind would weigh: Everything is the whole library plus the
  // reading data (the safety copies stay out); Reading only, that data and the
  // books' details. Stored uncompressed, so close to the file's real size.
  const items = (key) => store.usage?.groups?.find((g) => g.key === key)?.items || [];
  const sum = (list) => list.reduce((n, i) => n + i.bytes, 0);
  const readingBytes = sum(items("reading").filter((i) => i.key !== "snapshots"));
  const estimate = {
    [KIND.full]: store.usage ? sum(items("library")) + readingBytes : 0,
    [KIND.data]: store.usage ? sum(items("library").filter((i) => i.key === "details")) + readingBytes : 0,
  };
  const busy = bk.busy;
  const latest = [lastFull && { ...lastFull, kind: KIND.full }, lastData && { ...lastData, kind: KIND.data }]
    .filter(Boolean)
    .sort((x, y) => y.at - x.at)[0];

  const status = h(
    "div",
    { class: "bk-status" + (due ? " is-due" : " is-ok"), "data-key": "backup:status" },
    h("span", { class: "bk-status__icon", "aria-hidden": "true", html: due ? SHIELD_DUE : SHIELD_OK }),
    h(
      "div",
      { class: "bk-status__text" },
      h("span", { class: "bk-status__title" }, at ? `Backed up ${agoLabel(at)}` : "Not backed up yet"),
      h("span", { class: "bk-status__sub", "data-key": "backup:why" }, statusLine(st, latest))
    )
  );

  const kindOpt = (kind, title, desc, lastOf) =>
    option(
      { class: "bk-kind", key: `backup:kind:${kind}`, on: bk.kind === kind, label: title, disabled: !!busy, pick: () => ((bk.kind = kind), (bk.ready = null), renderList()) },
      h("span", { class: "bk-kind__radio", "aria-hidden": "true" }),
      h("span", { class: "bk-kind__title" }, title),
      h("span", { class: "bk-kind__desc" }, desc),
      // The last one's real size; before any, what it should come to.
      h(
        "span",
        { class: "bk-kind__meta", "data-key": `backup:${kind}-last` },
        lastOf
          ? `Last: ${agoLabel(lastOf.at)}${lastOf.bytes ? ` · ${formatBytes(lastOf.bytes)}` : ""}`
          : estimate[kind]
            ? `About ${formatBytes(estimate[kind])}`
            : " "
      )
    );

  const action = busy && busy.kind !== "restore"
    ? progressBar()
    : bk.ready
      ? h(
          "button",
          { class: "bk-go", type: "button", "data-key": "backup:save", onclick: shareReady },
          `Save backup · ${formatBytes(bk.ready.file.size)}`
        )
      : h(
          "button",
          { class: "bk-go", type: "button", "data-key": "backup:start", disabled: !!busy || !!cl.busy, onclick: () => startBackup(bk.kind) },
          "Back up now"
        );

  const done = bk.note && !bk.error;
  return section(
    "Backup",
    h(
      "div",
      { class: "set-card bk-card" },
      status,
      h(
        "div",
        { class: "bk-kinds", role: "radiogroup", "aria-label": "What to back up" },
        kindOpt(KIND.full, "Everything", "Books, covers and all your reading", lastFull),
        kindOpt(KIND.data, "Reading only", "Progress, stats, settings — no books", lastData)
      ),
      destRow(),
      action,
      // What just happened (and nothing when nothing did).
      h(
        "p",
        { class: "bk-note" + (bk.error ? " is-err" : done ? " is-done" : ""), role: "status", "data-key": "backup:note", hidden: !(bk.ready || bk.note) },
        done && !bk.ready ? h("span", { class: "bk-note__check", "aria-hidden": "true", html: CHECK }) : null,
        bk.ready ? "Ready — tap Save to choose where it goes." : bk.note || ""
      )
    )
  );
}

// Above the button: where the backup goes, as one row — the cloud connected,
// the file picked last time (replaced each time: the browser tells Ream its
// name, not its folder), or, before any, what to pick. Its button saves
// elsewhere this once (a file instead of the cloud; another file).
const DEST_ICON = {
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  pick: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5"/><path d="M9.5 13.5L12 11l2.5 2.5"/>',
  share: '<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/>',
  download: '<path d="M12 3v12"/><path d="M8 11l4 4 4-4"/><path d="M4 19h16"/>',
};
const destIcon = (key) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${DEST_ICON[key]}</svg>`;

function destRow() {
  const busy = !!bk.busy;
  const row = ({ icon, on = false, title, sub, key = null, button = null }) =>
    h(
      "div",
      { class: "bk-dest", "data-key": "backup:where" },
      h("span", { class: "bk-dest__icon" + (on ? " is-on" : ""), "aria-hidden": "true", html: icon }),
      h(
        "div",
        { class: "bk-dest__text" },
        h("span", { class: "bk-dest__title", "data-key": key }, title),
        h("span", { class: "bk-dest__sub" }, sub)
      ),
      button
    );
  const elsewhere = (key, label, onclick) =>
    h("button", { class: "set-btn bk-dest__btn", type: "button", "data-key": key, disabled: busy, onclick }, label);

  const cloud = cloudConnected();
  if (cloud)
    return row({
      icon: CLOUD_MARK[cloud.id],
      on: true,
      title: cloud.where,
      sub: `A new file each time · the last ${KEEP_IN_CLOUD} kept`,
      key: "backup:place",
      button: elsewhere("backup:to-file", "Save a file", () => startBackup(bk.kind, { toFile: true })),
    });
  const name = rememberedPlace(bk.kind);
  if (name)
    return row({
      icon: destIcon("file"),
      title: name,
      sub: "The file you picked · replaced each time",
      key: "backup:place",
      button: elsewhere("backup:change", "Save elsewhere", () => startBackup(bk.kind, { fresh: true })),
    });
  const w = saveWhere();
  const more = cloudServices().length && w.how !== "share" ? " Or connect a cloud below." : "";
  return row({ icon: destIcon(w.how === "picker" ? "pick" : w.how), title: w.title, sub: w.sub + more });
}

// ---- Cloud ------------------------------------------------------------------
// Connect one service (src/cloud.js); then Back up now sends there, and
// Restore can fetch from there. Shown only when this build knows a service.
// Each service is a row with its mark; connected, the one row says so (and
// whose account) — where the backups go is said once, under Back up now.
// What goes wrong while connecting is said here, in this card, not up there.
const cl = { busy: null, error: null, fresh: null }; // busy: "connect:<id>" | "list"; fresh: the id just connected
const CLOUD_MARK = {
  // Monochrome marks, drawn in the card's own colours.
  gdrive:
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 10l-6 10-3-5 6-10z"/><path d="M9 15h12l-3 5H6"/><path d="M15 15L9 5h6l6 10z"/></svg>',
  dropbox:
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 3.5l5 3.2-5 3.2-5-3.2z"/><path d="M17 3.5l5 3.2-5 3.2-5-3.2z"/><path d="M7 9.9l5 3.2-5 3.2-5-3.2z"/><path d="M17 9.9l5 3.2-5 3.2-5-3.2z"/><path d="M7 18.1l5 3 5-3"/></svg>',
};
const CLOUD_HINT = { gdrive: "Into a “Ream backups” folder", dropbox: "Into Apps › Ream" };
const cloudMark = (id, on = false) => h("span", { class: "cl-mark" + (on ? " is-on" : ""), "aria-hidden": "true", html: CLOUD_MARK[id] || "" });

function cloudSection() {
  const services = cloudServices();
  if (!services.length) return null;
  const on = cloudConnected();
  const busy = !!bk.busy || !!cl.busy;
  // Just connected: the row glows green once.
  if (cl.fresh) setTimeout(() => (cl.fresh = null), 1700);
  const rows = on
    ? [
        h(
          "div",
          { class: "set-row cl-row" + (cl.fresh === on.id ? " is-fresh" : ""), "data-key": `cloud:${on.id}` },
          cloudMark(on.id, true),
          h(
            "div",
            { class: "set-row__head" },
            h("span", { class: "set-row__label" }, on.label, h("span", { class: "set-tag cl-tag" }, "Connected")),
            h("span", { class: "set-row__hint cl-account", title: on.account || null }, on.account || CLOUD_HINT[on.id])
          ),
          h("button", { class: "set-btn", type: "button", "data-key": "cloud:disconnect", disabled: busy, onclick: askDisconnect }, "Disconnect")
        ),
      ]
    : services.map((c) => {
        const connecting = cl.busy === `connect:${c.id}`;
        return h(
          "div",
          { class: "set-row cl-row", "data-key": `cloud:${c.id}` },
          cloudMark(c.id),
          rowHead(c.label, CLOUD_HINT[c.id]),
          h(
            "button",
            { class: "set-btn", type: "button", "data-key": `cloud:connect:${c.id}`, disabled: busy, "aria-busy": connecting ? "true" : null, onclick: () => connect(c) },
            connecting ? "Connecting…" : "Connect"
          )
        );
      });
  return section(
    "Cloud",
    h(
      "div",
      { class: "set-card" },
      rows,
      cl.error ? h("p", { class: "bk-note is-err cl-note", role: "alert", "data-key": "cloud:note" }, cl.error) : null,
      h(
        "p",
        { class: "cl-about" },
        on
          ? `Each backup goes there as a new file; the last ${KEEP_IN_CLOUD} of each kind are kept.`
          : "Connect one and Back up now sends there — nothing to pick each time. Ream sees only the files it makes."
      )
    )
  );
}
function cloudFailed(err) {
  console.warn("Connect:", err);
  cl.error = err?.message || String(err);
}
async function connect(c) {
  if (cl.busy || bk.busy) return;
  cl.busy = `connect:${c.id}`;
  cl.error = null;
  renderList();
  try {
    const on = await connectCloud(c.id); // Dropbox leaves for dropbox.com here
    cl.fresh = on.id;
  } catch (err) {
    cloudFailed(err);
  }
  cl.busy = null;
  renderList();
}
async function askDisconnect() {
  const on = cloudConnected();
  if (!on) return;
  const ok = await showConfirmSheet(
    `Disconnect ${on.label}?`,
    `Backups go back to being saved as files. The backups already in ${on.label} stay there.`,
    "Disconnect"
  );
  if (!ok) return;
  await disconnectCloud();
  cl.fresh = cl.error = null;
  setNote(null);
  renderList();
}
/**
 * A cloud sign-in came back (Dropbox, at launch): show how it went on Storage
 * — and, when it was started to restore (the empty Library), go on to that.
 */
export function cloudSignedIn({ ok, message, service, then }) {
  cl.error = ok ? null : message;
  cl.fresh = ok ? service : null;
  openSettingsTab("storage");
  if (ok && then === "restore") chooseCloudBackup();
  else list?.querySelector(".cl-row")?.scrollIntoView({ block: "nearest" });
}

/**
 * Restore from a cloud service, from outside Settings (the empty Library's
 * "Restore from a backup"): connect it first if need be — inside the tap, for
 * Google's window — then, on Storage (where the download's progress shows),
 * the list of backups there.
 */
export async function restoreFromCloud(id) {
  if (cloudConnected()?.id !== id) {
    const svc = cloudServices().find((c) => c.id === id);
    try {
      await connectCloud(id, { then: "restore" }); // Dropbox leaves for dropbox.com here
    } catch (err) {
      console.warn("Connect:", err);
      await settled();
      await showNoticeSheet(`${svc?.label || "The cloud"} wasn’t connected`, err?.message || String(err));
      return;
    }
    cl.fresh = id;
  }
  await settled();
  openSettingsTab("storage");
  await chooseCloudBackup();
}
// Wait for the sheet the tap came from to finish closing before moving on.
async function settled() {
  while (overlayOpen()) await new Promise((r) => setTimeout(r, 16));
}

// "Today, 07:46" / "Yesterday, 21:04" / "3 Dec, 21:04" (and the year, if not this one).
function dayTime(at) {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  const date = d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  });
  return `${date}, ${time}`;
}
const KIND_LABEL = { full: "Everything", data: "Reading only" };

async function chooseCloudBackup() {
  const cloud = cloudConnected();
  if (bk.busy || cl.busy || !cloud) return;
  cl.busy = "list";
  renderList();
  let found;
  try {
    found = await listCloudBackups();
  } catch (err) {
    cl.busy = null;
    renderList();
    await showNoticeSheet(`Couldn’t look in ${cloud.label}`, err?.message || String(err));
    return;
  }
  cl.busy = null;
  renderList();
  if (!found.length) {
    await showNoticeSheet("No backups there yet", `There’s no Ream backup in ${cloud.where} yet. Back up now from this phone first, or from the device that has your library.`);
    return;
  }
  showActionSheet(
    found.map((e) => ({
      label: [
        h("span", { class: "action-item__main" }, KIND_LABEL[backupKindOf(e.name)] || e.name.replace(/\.zip$/i, "")),
        h("span", { class: "action-item__sub" }, [e.at ? dayTime(e.at) : null, formatBytes(e.size)].filter(Boolean).join(" · ")),
      ],
      onClick: () => fetchAndRestore(e, cloud),
    })),
    { title: `Restore from ${cloud.label}` }
  );
}
async function fetchAndRestore(entry, cloud) {
  bk.busy = { kind: "restore", pct: 0, phase: "download" };
  renderList();
  let file;
  try {
    file = await downloadFromCloud(entry, {
      onProgress: (f) => {
        bk.busy.pct = Math.min(100, Math.round(f * 100));
        paintBusy();
      },
    });
  } catch (err) {
    bk.busy = null;
    renderList();
    await showNoticeSheet(`Couldn’t fetch it from ${cloud.label}`, err?.message || String(err));
    return;
  }
  bk.busy = null;
  renderList();
  await restoreFromFile(file);
}

// Restore: from a backup file, or back to one of the safety copies Ream keeps
// by itself (folded away until asked for).
function restoreSection() {
  backupInput(); // there from the start, so a file can be set on it (tests)
  const busy = bk.busy;
  const list_ = bk.snapshots;
  const restoring = busy?.kind === "restore";
  const fileRow = h(
    "div",
    { class: "set-row", "data-key": "backup:restore-row" },
    rowHead("From a backup file", restoring ? null : "Nothing else in your library is removed."),
    restoring
      ? null
      : h("button", { class: "set-btn", type: "button", "data-key": "backup:restore", disabled: !!busy, onclick: chooseBackupFile }, "Choose file…")
  );
  const cloud = cloudConnected();
  const cloudRow =
    cloud && !restoring
      ? h(
          "div",
          { class: "set-row", "data-key": "backup:cloud-restore-row" },
          rowHead(`From ${cloud.label}`, `The last ${KEEP_IN_CLOUD} backups of each kind.`),
          h(
            "button",
            { class: "set-btn", type: "button", "data-key": "backup:cloud-restore", disabled: !!busy || !!cl.busy, "aria-busy": cl.busy === "list" ? "true" : null, onclick: chooseCloudBackup },
            cl.busy === "list" ? "Looking…" : "Choose…"
          )
        )
      : null;
  const n = list_?.length;
  const toggleRow = h(
    "button",
    {
      class: "set-row bk-snaps" + (bk.snapsOpen ? " is-open" : ""),
      type: "button",
      "aria-expanded": String(!!bk.snapsOpen),
      "data-key": "snapshots:toggle",
      onclick: () => ((bk.snapsOpen = !bk.snapsOpen), renderList()),
    },
    rowHead("Safety copies", "Taken by Ream before each update and restore."),
    h("span", { class: "bk-snaps__end" }, n ? h("span", { class: "set-row__value" }, String(n)) : null, h("span", { class: "bk-snaps__chev", "aria-hidden": "true", html: CHEVRON }))
  );
  const snapRows = !bk.snapsOpen
    ? []
    : !list_
      ? [h("div", { class: "set-row set-row--part" }, rowHead("Looking…"))]
      : !list_.length
        ? [h("div", { class: "set-row set-row--part", "data-key": "snapshot:none" }, rowHead("None yet", "The first is taken at the next update of Ream."))]
        : [
            ...list_.map((s) =>
              h(
                "div",
                { class: "set-row set-row--part", "data-key": `snapshot:${s.id}`, "data-snapshot": s.reason },
                rowHead(
                  s.reason === "restore" ? "Before a restore" : `Before Ream ${s.version}`,
                  [when(s.at), books_(s.summary?.books || 0), s.summary?.progress ? `progress in ${s.summary.progress}` : null]
                    .filter(Boolean)
                    .join(" · ")
                ),
                h(
                  "button",
                  { class: "set-btn", type: "button", "data-key": `snapshot:${s.id}:restore`, disabled: !!busy, onclick: () => askRestoreSnapshot(s) },
                  "Go back"
                )
              )
            ),
            h(
              "p",
              { class: "bk-snaps__about" },
              "Reading data only — no book files — kept inside Ream, so they go if the browser’s data is cleared. Not a replacement for a backup."
            ),
          ];
  return section(
    "Restore",
    h("div", { class: "set-card" }, restoring ? h("div", { class: "bk-restoring" }, progressBar()) : fileRow, cloudRow, toggleRow, ...snapRows)
  );
}

// General: the app's own settings, whatever you read — one section each.
function generalSections() {
  return [
    section(
      "Reader",
      h(
        "div",
        { class: "set-card" },
        h(
          "div",
          { class: "set-row set-row--stack" },
          rowHead("Keep the screen awake", "While reading, after your last scroll or tap."),
          seg("Keep the screen awake", "awake", AWAKE.map((k) => [k, AWAKE_LABEL[k], AWAKE_LABEL[k]]), awake(), (v) => setUi("keepAwake", v === DEFAULT_AWAKE ? undefined : v))
        ),
        toggle("Text selection", "select", selectOn(), () => setUi("textSelect", selectOn() ? "off" : undefined), {
          hint: selectOn()
            ? "Press and hold a word in a book to select it."
            : "Off: a long press on a book’s text does nothing, so nothing gets selected by accident.",
        })
      )
    ),
    // In beta: off until switched on here (src/lib/features.js). Reading is
    // timed either way, so switching it on shows everything read so far.
    section(
      "Reading stats",
      h(
        "div",
        { class: "set-card" },
        toggle("Show reading stats", "stats", statsShown(), () => setUi("stats", statsShown() ? undefined : "on"), { tag: "Beta" }),
        // Two versions of the stats screen side by side while they're compared
        // (src/statsview.js, src/statsview2.js); ui.stats "on" or "v2".
        statsShown()
          ? h(
              "div",
              { class: "set-row set-row--stack" },
              rowHead(
                "Stats screen",
                statsVersion(ui.stats) === 2
                  ? "V2: how much you read in a day, week, month or year — and on average."
                  : "V1: each week or month against your usual."
              ),
              seg(
                "Stats screen",
                "statsv",
                [
                  [1, "V1", "Version 1"],
                  [2, "V2", "Version 2"],
                ],
                statsVersion(ui.stats),
                (v) => setUi("stats", v === 2 ? "v2" : "on")
              )
            )
          : null
      )
    ),
    // Off by default; for checking what Ream stores (src/lib/features.js devOn).
    section(
      "Developer",
      h(
        "div",
        { class: "set-card" },
        toggle("Developer mode", "dev", devShown(), () => setUi("dev", devShown() ? undefined : "on"))
      )
    ),
  ];
}

// ---- Pieces ---------------------------------------------------------------
const section = (label, ...kids) => h("section", { class: "set-section" }, h("h2", { class: "set-label" }, label), ...kids);

// `tag`: a small pill after the label ("Beta").
function rowHead(label, hint = null, tag = null) {
  return h(
    "div",
    { class: "set-row__head" },
    h("span", { class: "set-row__label" }, label, tag ? h("span", { class: "set-tag" }, tag) : null),
    hint ? h("span", { class: "set-row__hint" }, hint) : null
  );
}

// One choice of a radio group (theme tiles, typefaces, segments).
function option({ class: cls, key, on, label, disabled = false, pick }, ...kids) {
  return h(
    "button",
    {
      class: cls + (on ? " is-on" : ""),
      type: "button",
      role: "radio",
      "aria-checked": String(on),
      "aria-label": label,
      "data-key": key,
      disabled,
      onclick: () => !on && pick(),
    },
    ...kids
  );
}

// A segmented control: [value, content, label, off?] per choice (`off`: that
// one choice can't be had).
function seg(name, key, items, current, pick, disabled = false) {
  return h(
    "div",
    { class: "set-seg", role: "radiogroup", "aria-label": name },
    items.map(([value, content, label, off = false]) =>
      option({ class: "set-seg__opt", key: `${key}:${value}`, on: value === current, label, disabled: disabled || off, pick: () => pick(value) }, content)
    )
  );
}

// A row that is one big switch.
function toggle(label, key, on, flip, { hint = null, disabled = false, tag = null } = {}) {
  return h(
    "button",
    {
      class: "set-row set-row--switch" + (disabled ? " is-off" : ""),
      type: "button",
      role: "switch",
      "aria-checked": String(on),
      "data-key": key,
      disabled,
      onclick: flip,
    },
    rowHead(label, hint, tag),
    h("span", { class: "proof-switch" + (on ? " proof-switch--on" : ""), "aria-hidden": "true" })
  );
}

const icon = (html) => h("span", { class: "set-seg__icon", "aria-hidden": "true", html });
const svgOf = (paths) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">${paths}</svg>`;
// Three lines drawn at each spacing's gap.
const spacingIcon = (gap) => svgOf([12 - gap, 12, 12 + gap].map((y) => `<path d="M5 ${y}h14"/>`).join(""));
// The column: three lines as wide as the setting.
const widthIcon = (w) => svgOf([7, 12, 17].map((y) => `<path d="M${12 - w / 2} ${y}h${w}"/>`).join(""));
// Fit: a page with arrows across it (width) or down it (page).
const fitIcon = (page) =>
  svgOf(
    '<rect x="6" y="3.5" width="12" height="17" rx="1.5"/>' +
      (page ? '<path d="M12 7.5v9M10 9.5l2-2 2 2M10 14.5l2 2 2-2"/>' : '<path d="M8.5 12h7M10.5 10l-2 2 2 2M13.5 10l2 2-2 2"/>')
  );
// Two pages, one above the other, `gap` apart.
const gapIcon = (gap) => {
  const h1 = (18 - gap) / 2;
  return svgOf(`<rect x="6" y="3" width="12" height="${h1}" rx="1"/><rect x="6" y="${3 + h1 + gap}" width="12" height="${h1}" rx="1"/>`);
};
// Paragraphs: a gap between two blocks, or an indented first line.
const paraIcon = (indent) =>
  svgOf(
    indent
      ? '<path d="M8 6h11M5 10h14M5 14h14M8 18h11"/>'
      : '<path d="M5 5h14M5 9h10M5 15h14M5 19h10"/>'
  );
