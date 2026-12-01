// =========================================================================
// Reading settings, applied. One set of settings for every book, kept with
// the other UI prefs (ui.readerPrefs; the PDF page colours in ui.pdfPages,
// the keep-awake time in ui.keepAwake and text selection in ui.textSelect)
// and edited on the Settings screen
// (src/settings.js) — nothing inside the reader. The CSS itself is built by
// src/lib/reader-prefs.js; this module:
//
//   • injects the reading theme and the settings' overrides into each chapter
//     document (EPUBs; a PDF only takes the page colours), text selection
//     included,
//   • recolours the reader's chrome (bars, background, the Ream mark) for the
//     chosen page while reading — every other screen stays dark,
//   • supplies the layout key saved reading spots are measured in, and
//   • keeps your place in the text when the layout changes under you.
//
// ROLLBACK: READER_SETTINGS = false in src/lib/reader-prefs.js hides the
// Settings button and ignores every stored setting — the reader is exactly as
// before.
// =========================================================================
import readerThemeCss from "./reader-theme.css?raw";
import { ui } from "./state.js";
import {
  READER_SETTINGS, DEFAULTS, PALETTES, PDF_VIEW_DEFAULTS, normalizePrefs, prefsCss, themeCss, layoutKey, pdfPageColors,
  normalizePdfView, isLegacyPdfView, fontFaces, withoutFaces, primaryFamily, textSelectOn, SELECT_OFF_CSS,
} from "./lib/reader-prefs.js";

const THEME_ID = "webnovel-theme";
const STYLE_ID = "ream-reader-prefs";
const SELECT_ID = "ream-reader-select";

// The theme CSS references fonts as `url("/fonts/...")`. That string is
// injected into the epub iframe, whose base URL is the book's internal document
// — so a relative or root-absolute path won't resolve to our site (root-
// absolute also drops the GitHub Pages project subpath). Rewrite `/fonts/` to a
// fully-qualified URL derived from this module's own location (`../fonts/`
// relative to /assets/*.js in prod, /fonts/ in dev), which is stable across SPA
// route changes. The SW precaches the woff2, so this works offline too.
const READER_FONT_DIR = new URL("../fonts/", import.meta.url).href;
export const READER_THEME_CSS = readerThemeCss.replaceAll('url("/fonts/', `url("${READER_FONT_DIR}`);

/** The reading settings in force (the defaults while the feature is off). */
export const readerPrefs = () => (READER_SETTINGS ? normalizePrefs(ui.readerPrefs) : { ...DEFAULTS });
/** PDFs: pages redrawn in the theme's colours ("dark pages") rather than as printed. */
export const pdfThemed = () => ui.pdfPages === "dark";
/** PDFs: how the pages are laid out — trim, fit, spacing (ui.pdfView; src/pdf.js). */
export const pdfView = () => (READER_SETTINGS ? normalizePdfView(ui.pdfView) : { ...PDF_VIEW_DEFAULTS });

let host = null; // { getContainer, getContents, savePosition, getLang }
let isPdf = false;

// The page the reader shows: the theme's, except a PDF printed as is, which
// keeps the dark surround it always had.
const shownTheme = () => (isPdf && !pdfThemed() ? "dark" : readerPrefs().theme);

/** The colours to draw a PDF's pages in, or null for as printed. */
export const pdfColors = () => (pdfThemed() ? pdfPageColors(readerPrefs().theme) : null);

// Content hook: the reading theme, inline, so the text paints already styled
// (no flash, no fetch, works offline). "Keep the book's own formatting" leaves
// out the theme's typeface / alignment / spacing rules. The reading face
// itself comes already loaded when it can (shareFace), and its @font-face
// rules are then left out.
export function injectReaderTheme(contents) {
  const doc = contents?.document;
  if (!doc) return;
  const prefs = isPdf ? DEFAULTS : readerPrefs();
  const family = primaryFamily(prefs.font);
  const css = themeCss(READER_THEME_CSS, prefs);
  writeStyle(doc, THEME_ID, shareFace(doc, family) ? withoutFaces(css, family) : css);
}

// ---- One loaded face for every chapter -----------------------------------
// Every chapter is a fresh document. Left to the theme's @font-face rules,
// each one fetches the face again (through the service worker), keeps its
// text unseen until it arrives (font-display: block) and then lays the
// chapter out a second time in it — most of the time a chapter change took.
// Instead the face is loaded once here, in the app, and the loaded FontFace
// objects are added to each chapter's own font set as it is created: the
// text lays out once, in the right face, with nothing to fetch. Until the
// face has loaded (the first chapter after launch, a typeface just picked),
// or in a browser that won't take a face from another document, the
// theme's rules load it in the chapter as before.
const THEME_FACES = fontFaces(READER_THEME_CSS);
const faceLoads = new Map(); // family -> the load under way, or its FontFaces once loaded
let canShareFaces = typeof FontFace === "function";

function loadFace(family) {
  if (!family || !canShareFaces || faceLoads.has(family)) return;
  const faces = THEME_FACES.filter((f) => f.family === family).map(
    (f) =>
      new FontFace(f.family, `url("${f.url}")`, {
        weight: f.weight,
        style: f.style,
        unicodeRange: f.unicodeRange,
        display: f.display,
      })
  );
  if (!faces.length) return;
  faceLoads.set(
    family,
    Promise.all(faces.map((f) => f.load())).then(
      () => faceLoads.set(family, faces),
      // Not cached and offline, say: the chapters load it themselves, and
      // the next chapter tries again.
      () => faceLoads.delete(family)
    )
  );
}

// Add the family's loaded faces to a chapter document. False when they
// aren't ready (loading starts) or can't be shared — the theme's rules then
// stay in.
function shareFace(doc, family) {
  const faces = faceLoads.get(family);
  if (!Array.isArray(faces)) {
    loadFace(family);
    return false;
  }
  const set = doc.fonts;
  if (!set?.add) return false;
  try {
    for (const f of faces) if (!set.has(f)) set.add(f);
    return true;
  } catch (err) {
    console.warn("Can't share the reading face with the chapter:", err);
    canShareFaces = false;
    return false;
  }
}

/** Start loading the reading face, so the first chapter opened already has it. */
export function preloadReaderFace() {
  loadFace(primaryFamily(readerPrefs().font));
}

// Content hook: the settings' overrides go in after the reading theme (and
// after the rendition's critical-background rule), so they win. Nothing is
// added for the defaults; a PDF's end-of-chapter document only takes the
// page colours, and only when its pages are drawn in them.
export function injectReaderPrefs(contents) {
  const doc = contents?.document;
  if (!doc) return;
  const p = readerPrefs();
  if (isPdf) return writeStyle(doc, STYLE_ID, pdfThemed() ? prefsCss(p, { colorsOnly: true }) : "");
  // Hyphenation needs to know the language; a chapter that doesn't say gets
  // the book's (an attribute on <html> — the text, and so every saved spot,
  // is untouched).
  const root = doc.documentElement;
  if (p.hyphenate && root && !root.getAttribute("lang") && !root.getAttribute("xml:lang")) {
    root.setAttribute("lang", host?.getLang?.() || "en");
  }
  writeStyle(doc, STYLE_ID, prefsCss(p));
  // Text selection (General): off, the chapter's text can't be selected.
  writeStyle(doc, SELECT_ID, textSelectOn(ui.textSelect) ? "" : SELECT_OFF_CSS);
}

function writeStyle(doc, id, css) {
  let s = doc.getElementById(id);
  if (!css) return s?.remove();
  if (s?.textContent === css) return;
  if (!s) {
    s = doc.createElement("style");
    s.id = id;
  }
  s.textContent = css;
  // The theme goes first in <head>'s run of our styles; the overrides are
  // (re-)appended so they are always last, after it.
  const head = doc.head || doc.documentElement;
  if (id === STYLE_ID || !s.isConnected) head.appendChild(s);
  if (id === THEME_ID) {
    const over = doc.getElementById(STYLE_ID);
    if (over) head.appendChild(over);
  }
}

// Saved reading spots pair a CFI with a pixel offset, and the offset only
// means something in the layout it was measured in (lib layoutKey: "" for the
// default layout, so every spot saved before these settings existed still
// matches). reader.js stores it with each spot and only restores the pixel
// offset when it matches (otherwise the CFI alone places you).
export function readerLayoutKey() {
  // "" for the untrimmed layout every PDF spot was first saved in.
  if (isPdf) return isLegacyPdfView(pdfView()) ? "" : "pdf-view";
  return layoutKey(readerPrefs());
}
// Whether a spot's saved pixel offset can be trusted now. A PDF spot (a page
// and how far down it) is exact at any size, so the offset is only an extra —
// and in a trimmed or refitted view, where pages can still be re-measured as
// they're first looked at, it's left out: the page and fraction alone place you.
export function samePixelLayout(stored) {
  if (isPdf && !isLegacyPdfView(pdfView())) return false;
  return (stored || "") === readerLayoutKey();
}

// The background epub.js paints before the chapter's own styles land.
export const readerPageColor = () => PALETTES[shownTheme()].page;

// Called each time a book opens in the reader.
export function mountReaderPrefs(opts, { pdf }) {
  host = opts;
  isPdf = !!pdf;
  loadFace(primaryFamily((isPdf ? DEFAULTS : readerPrefs()).font));
  applyChrome();
}

// Leaving the reader: the rest of the app keeps its own colours.
export function unmountReaderPrefs() {
  host = null;
  delete document.documentElement.dataset.readerTheme;
  setThemeColor(null);
}

// Everything around the page — bars, background, drawer, sheets, the Soul Sea
// — follows it (style.css, html[data-reader-theme]: on <html> so the sheets
// appended to <body> follow too); the dark page is the app's own look.
function applyChrome() {
  const t = shownTheme();
  const root = document.documentElement;
  if (t === "dark") delete root.dataset.readerTheme;
  else root.dataset.readerTheme = t;
  setThemeColor(t === "dark" ? null : PALETTES[t].page);
}

// The phone's status bar / browser UI colour follows the page while reading.
let themeColorWas = null;
function setThemeColor(color) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  if (themeColorWas === null) themeColorWas = meta.content;
  meta.content = color || themeColorWas;
}

/**
 * Re-apply the settings to the book that is open (after a change — the PDF
 * page colours from the drawer, say): restyle every chapter on screen,
 * keeping your place, and recolour the chrome. A no-op with no book open.
 */
export function restyleReader() {
  preloadReaderFace(); // a typeface just picked: the next chapters get it loaded
  if (!host) return;
  host.setPdfView?.(); // a PDF's pages: colours and layout
  const restyle = () => {
    for (const c of host?.getContents?.() || []) {
      injectReaderTheme(c);
      injectReaderPrefs(c);
    }
  };
  // A PDF's pages don't reflow (only its end card recolours).
  if (isPdf) restyle();
  else keepPlace(restyle, () => host?.savePosition?.());
  applyChrome();
}

// ---- Keeping your place -------------------------------------------------
// A new size or spacing reflows the whole chapter; left alone, the same
// scrollTop would land paragraphs away. So note which line is at the top of
// the screen (an element and how far into it), restyle, then hold that spot
// at the top while epub.js re-measures the view — until the layout settles,
// or the reader scrolls. Then save the spot: the saved resume offset is in
// pixels of the old layout, and holding still fires no fresh save.
const TOP_INSET = 12; // px below the scroller's top edge used as the anchor line
const SETTLE_MS = 300;
const MAX_MS = 1500;
function keepPlace(restyle, settled) {
  const c = host?.getContainer?.();
  const frame = c?.querySelector("iframe");
  const doc = frame?.contentDocument;
  if (!c || !doc?.body) return restyle();
  const frameTop = () => frame.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop;
  const lineY = c.scrollTop + TOP_INSET - frameTop(); // in the chapter's own coordinates
  let anchor = null;
  let ratio = 0;
  for (const n of doc.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, blockquote, img, hr")) {
    const r = n.getBoundingClientRect();
    if (r.height > 0 && r.bottom > lineY) {
      anchor = n;
      ratio = Math.max(0, Math.min(1, (lineY - r.top) / r.height));
      break;
    }
  }
  restyle();
  // At the very top, stay there (once the view has re-measured, save).
  if (!anchor || c.scrollTop <= 0) return void setTimeout(settled, SETTLE_MS * 2);
  let stop = false;
  const quit = () => (stop = true);
  const evs = ["wheel", "touchstart", "pointerdown", "keydown"];
  for (const e of evs) c.addEventListener(e, quit, { passive: true, once: true });
  const t0 = performance.now();
  let lastH = -1;
  let stableSince = t0;
  const pin = () => {
    if (stop || !anchor.isConnected) return done();
    const r = anchor.getBoundingClientRect();
    c.scrollTop = frameTop() + r.top + ratio * r.height - TOP_INSET;
    const now = performance.now();
    if (c.scrollHeight !== lastH) {
      lastH = c.scrollHeight;
      stableSince = now;
    }
    if (now - stableSince > SETTLE_MS || now - t0 > MAX_MS) return done();
    requestAnimationFrame(pin);
  };
  const done = () => {
    for (const e of evs) c.removeEventListener(e, quit);
    settled();
  };
  requestAnimationFrame(pin);
}
