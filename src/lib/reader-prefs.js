// =========================================================================
// Reading settings — theme, typeface, size, weight, spacing, page width,
// paragraphs, justify, hyphenation and "keep the book's own formatting".
// Pure: turns the stored settings into the CSS that overrides
// reader-theme.css inside each chapter document (src/readerprefs.js injects
// it after the theme, so these rules win) and into the variant of the theme
// itself that "keep the book's own formatting" needs.
//
// The DEFAULTS are today's reading look exactly, and they produce NO CSS at
// all — a reader who never opens Settings gets the untouched theme. To roll
// the feature back, set READER_SETTINGS to false: the Library's Settings
// button disappears and every stored setting is ignored.
//
// One set of settings for every book. Edited on the Settings screen
// (src/settings.js); there is deliberately no settings UI inside the reader.
// =========================================================================

export const READER_SETTINGS = true;

// ---- The choices ----------------------------------------------------------

// Page themes, in the order the Settings screen shows them.
export const THEMES = ["dark", "sepia", "light", "black"];

// Typefaces, in display order. `light`: the face has a light (300) cut —
// Noto Serif and Merriweather don't, so Settings disables Light for them (and
// the default Light reads as Regular there).
//
// Every face ships with the app (public/fonts, declared in reader-theme.css),
// so a choice looks the same on every device — except System, which is the
// device's own face by definition. Noto Serif is Android's own serif (its
// exact 1.070 files): the face the default "Georgia, serif" really drew on
// Android, where Georgia doesn't exist. It is also the fallback behind the
// other serifs, for the scripts they don't cover (Cyrillic, Greek).
export const FONTS = {
  noto: { label: "Noto Serif", stack: '"Noto Serif", serif', light: false },
  spectral: { label: "Spectral", stack: '"Spectral", "Noto Serif", serif', light: true },
  merriweather: { label: "Merriweather", stack: '"Merriweather", "Noto Serif", serif', light: false },
  literata: { label: "Literata", stack: '"Literata", "Noto Serif", serif', light: true },
  inter: {
    label: "Inter",
    stack: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    light: true,
  },
  legible: {
    label: "Legible",
    stack: '"Atkinson Hyperlegible Next", system-ui, -apple-system, sans-serif',
    light: true,
  },
  // The device's own interface face (San Francisco on Apple, Roboto on
  // Android, Segoe UI on Windows) — nothing to download.
  system: {
    label: "System",
    stack: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    light: true,
  },
};

// Text size steps, in % of the theme's size (18.5px phone / 20px wide).
export const SIZES = [80, 90, 100, 110, 120, 135, 150, 170];

// Body / heading weights. "light" is the theme's own 300 / 500.
export const WEIGHTS = {
  light: { body: 300, heading: 500 },
  regular: { body: 400, heading: 500 },
  bold: { body: 600, heading: 700 },
};

// Line height for each spacing; "normal" is the theme's own 1.78.
export const SPACINGS = { compact: 1.55, normal: 1.78, relaxed: 2.05 };

// The reading column: its longest measure and its smallest side margin, on a
// phone and from 768px up (mirrors reader-theme.css). "normal" is the theme's.
export const WIDTHS = {
  narrow: { phone: [28, 40], wide: [29, 64] },
  normal: { phone: [33, 24], wide: [34, 40] },
  wide: { phone: [40, 16], wide: [42, 24] },
};

export const PARAGRAPHS = ["spaced", "indented"];

export const DEFAULTS = Object.freeze({
  theme: "dark",
  // A setting saved as "georgia" (the face before Noto Serif shipped) is no
  // longer a choice, so it reads as this default — the same face on Android.
  font: "noto",
  size: 100,
  weight: "light",
  spacing: "normal",
  width: "normal",
  paragraphs: "spaced",
  justify: false,
  hyphenate: false,
  original: false, // keep the book's own formatting
});

// Stored settings, cleaned: anything unknown falls back to the default, so a
// bad or stale record never breaks the reader.
export function normalizePrefs(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const pick = (ok, v, d) => (ok(v) ? v : d);
  const D = DEFAULTS;
  return {
    theme: pick((v) => THEMES.includes(v), p.theme, D.theme),
    font: pick((v) => Object.hasOwn(FONTS, v), p.font, D.font),
    size: pick((v) => SIZES.includes(v), p.size, D.size),
    weight: pick((v) => Object.hasOwn(WEIGHTS, v), p.weight, D.weight),
    spacing: pick((v) => Object.hasOwn(SPACINGS, v), p.spacing, D.spacing),
    width: pick((v) => Object.hasOwn(WIDTHS, v), p.width, D.width),
    paragraphs: pick((v) => PARAGRAPHS.includes(v), p.paragraphs, D.paragraphs),
    justify: p.justify === true,
    hyphenate: p.hyphenate === true,
    original: p.original === true,
  };
}

export const isDefault = (p) => Object.keys(DEFAULTS).every((k) => p[k] === DEFAULTS[k]);

// One step up (+1) or down (-1) the size ladder, held at its ends.
export function stepSize(size, dir) {
  const i = SIZES.indexOf(size);
  const at = i < 0 ? SIZES.indexOf(DEFAULTS.size) : i;
  return SIZES[Math.max(0, Math.min(SIZES.length - 1, at + dir))];
}

// Everything that moves text around on the page (all but the theme's
// colours). Saved reading spots pair a CFI with a pixel offset that only holds
// in the layout it was measured in, so they store this key with it: "" when
// the layout is the default one (every spot saved before these settings
// existed matches), else the layout settings themselves.
const LAYOUT = [
  "font",
  "size",
  "weight",
  "spacing",
  "width",
  "paragraphs",
  "justify",
  "hyphenate",
  "original",
];
export function layoutKey(prefs) {
  const p = normalizePrefs(prefs);
  if (LAYOUT.every((k) => p[k] === DEFAULTS[k])) return "";
  return LAYOUT.map((k) => (typeof p[k] === "boolean" ? (p[k] ? 1 : 0) : p[k])).join("|");
}

// ---- Keep the screen awake -------------------------------------------------
// How long the screen stays on after the last scroll or tap while reading
// (src/device.js). Kept with the other UI prefs as ui.keepAwake.
// ---- Text selection (General) ---------------------------------------------
// Press and hold selects text in a book (the browser's own selection) — on by
// default, kept as ui.textSelect "off" when switched off. Off, the chapter's
// text can't be selected and a long press brings up nothing, so a stray hold
// while reading never leaves a selection behind. PDFs are drawn as images:
// there is no text to select either way.
export const textSelectOn = (v) => v !== "off";
export const SELECT_OFF_CSS =
  "html, body, body * { -webkit-user-select: none !important; user-select: none !important; -webkit-touch-callout: none !important; }";

export const AWAKE = ["2", "5", "10", "always"];
export const DEFAULT_AWAKE = "5";
export const normalizeAwake = (v) => (AWAKE.includes(String(v)) ? String(v) : DEFAULT_AWAKE);
export const awakeMs = (v) => {
  const a = normalizeAwake(v);
  return a === "always" ? Infinity : Number(a) * 60 * 1000;
};

// ---- Colours ---------------------------------------------------------------
// Each theme's page, ink and the chapter-end card's colours. DARK is the
// theme's own (reader-theme.css) and is never written out; the others are
// derived from their page / text / heading so the card and links sit in the
// same family. `pdfPage`: the page colour a PDF is redrawn on (one step off
// the background, as the dark one is).
export const DARK = Object.freeze({
  page: "#1f2129",
  text: "#c6cbd3",
  heading: "#eef1f5",
  link: "#9aa6c9",
  pdfPage: "#23262f",
  pdfText: "#c9ced6",
});

// The light page. Warm paper, near-black ink; the accents keep the dark
// theme's blue-grey family, darkened to read on white.
export const LIGHT = Object.freeze({
  page: "#f7f5f0",
  text: "#2d2f35",
  heading: "#15171c",
  link: "#4a5d94",
  rule: "#dcd8ce",
  selection: "#d5dcef",
  label: "#8b8f98",
  cardBorder: "#dedad0",
  cardHover: "#efece5",
  kicker: "#80848e",
  num: "#7a7f89",
  chev: "#9a9ca5",
  lead: "#6b6f78",
  goText: "#ffffff",
  pdfPage: "#fdfcf9",
  // Proofreading marks in the text ("r, g, b"): to review, applied (a quiet
  // slate, not a colour), removed.
  proof: "61, 99, 194",
  done: "93, 97, 107",
  del: "176, 58, 45",
});

// Sepia: aged paper, brown ink; the accents are a warm umber.
export const SEPIA = Object.freeze({
  page: "#f3e8d4",
  text: "#45382a",
  heading: "#2a2017",
  link: "#8a5a32",
  rule: "#dfcfb2",
  selection: "#e8d4ac",
  label: "#9a8a72",
  cardBorder: "#e0d1b5",
  cardHover: "#ece0c8",
  kicker: "#93806a",
  num: "#8a7760",
  chev: "#a8977f",
  lead: "#76654f",
  goText: "#fbf5ea",
  pdfPage: "#f7eedf",
  proof: "58, 93, 158",
  done: "107, 91, 71",
  del: "163, 59, 43",
});

// Black (OLED): true black, softened grey ink; the dark theme's accents,
// one step quieter.
export const BLACK = Object.freeze({
  page: "#000000",
  text: "#b9bdc5",
  heading: "#e8eaee",
  link: "#8e9abd",
  rule: "#1f232b",
  selection: "#2a3442",
  label: "#555c67",
  cardBorder: "#1f2229",
  cardHover: "#0e0f13",
  kicker: "#646b76",
  num: "#6f7783",
  chev: "#5f626c",
  lead: "#7b7d87",
  goText: "#000000",
  pdfPage: "#08090b",
});

export const PALETTES = { dark: DARK, sepia: SEPIA, light: LIGHT, black: BLACK };

// The colours a PDF's pages are redrawn in, for the "in the theme's colours"
// page setting (PDF.js maps every colour onto this pair by lightness).
export function pdfPageColors(theme) {
  const c = PALETTES[theme] || DARK;
  return theme === "dark" || !PALETTES[theme]
    ? { background: DARK.pdfPage, foreground: DARK.pdfText }
    : { background: c.pdfPage, foreground: c.text };
}

// ---- The theme's typefaces, as data ----------------------------------------
// Each chapter is its own document, so a face declared only in the injected
// theme is fetched and decoded again for every chapter — through the service
// worker, with the text held unseen (font-display: block) until it arrives,
// then laid out a second time. src/readerprefs.js instead loads the chosen
// face once in the app and hands the loaded faces to each chapter; these are
// the theme's @font-face rules it builds them from.
const FACE_RULE = /@font-face\s*\{([^}]*)\}/g;
const descriptor = (body, name) => body.match(new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+)`))?.[1].trim();

/** The @font-face rules in `css`: { family, url, weight, style, unicodeRange, display }. */
export function fontFaces(css) {
  const out = [];
  for (const [, body] of css.matchAll(FACE_RULE)) {
    const family = descriptor(body, "font-family")?.replace(/^["']|["']$/g, "");
    const url = descriptor(body, "src")?.match(/url\(\s*["']?([^"')]+)["']?\s*\)/)?.[1];
    if (!family || !url) continue;
    out.push({
      family,
      url,
      weight: descriptor(body, "font-weight") || "normal",
      style: descriptor(body, "font-style") || "normal",
      unicodeRange: descriptor(body, "unicode-range") || "U+0-10FFFF",
      display: descriptor(body, "font-display") || "auto",
    });
  }
  return out;
}

/** The theme's @font-face rules for one family, dropped (they're supplied loaded instead). */
export function withoutFaces(css, family) {
  return css.replace(FACE_RULE, (rule, body) =>
    descriptor(body, "font-family")?.replace(/^["']|["']$/g, "") === family ? "" : rule
  );
}

/** The face a typeface choice reads in — the first family of its stack — or null for System. */
export function primaryFamily(font) {
  const stack = (FONTS[font] || FONTS[DEFAULTS.font]).stack;
  return stack.match(/^\s*"([^"]+)"/)?.[1] ?? null;
}

// ---- The theme, with or without the book's own formatting ---------------
// reader-theme.css marks the rules that override the book's typeface,
// alignment, indents and spacing; "keep the book's own formatting" drops them
// (and nothing else: colours, sizes and the page geometry stay).
const BOOK_FORMAT = /\/\* @ream-book-format \{ \*\/[\s\S]*?\/\* \} @ream-book-format \*\//g;
export function themeCss(theme, prefs) {
  return normalizePrefs(prefs).original ? theme.replace(BOOK_FORMAT, "") : theme;
}

// ---- The override stylesheet ----------------------------------------------
const px = (n) => `${Math.round(n * 100) / 100}px`;
const TEXT = "body, p, div, span, li, td, th, blockquote";
const HEADINGS = "h1, h2, h3, h4, h5, h6, p.ream-heading";

/**
 * The CSS for these settings ("" for the defaults). `colorsOnly`: just the
 * theme's colours (a PDF's end-of-chapter document — its pages keep their own
 * rendering).
 */
export function prefsCss(prefs, { colorsOnly = false } = {}) {
  const p = normalizePrefs(prefs);
  const out = [];
  const own = p.original; // the book keeps its typeface, alignment, indents, spacing

  if (!colorsOnly) {
    if (p.font !== DEFAULTS.font && !own) {
      // Every face in the theme goes through this one variable (the chapter-end
      // card's title too).
      out.push(`:root { --reader-serif: ${FONTS[p.font].stack}; }`);
    }

    if (p.weight !== DEFAULTS.weight) {
      const w = WEIGHTS[p.weight];
      out.push(
        `body, p { font-weight: ${w.body} !important; }`,
        `${HEADINGS} { font-weight: ${w.heading} !important; }`
      );
    }

    if (p.size !== DEFAULTS.size) {
      const f = p.size / 100;
      // Every size the theme sets in px, scaled — phone first, then the wide
      // step (mirrors reader-theme.css's own @media block). The paragraph gap
      // is the book's own when it keeps its formatting.
      out.push(
        `body { font-size: ${px(18.5 * f)} !important; }`,
        ...(own ? [] : [`p { margin-bottom: ${px(20 * f)} !important; }`]),
        `h1, h2, p.ream-heading { font-size: ${px(22 * f)} !important; }`,
        `h3 { font-size: ${px(19 * f)} !important; }`,
        `h4, h5, h6 { font-size: ${px(17 * f)} !important; }`,
        `@media (min-width: 768px) {`,
        `  body { font-size: ${px(20 * f)} !important; }`,
        ...(own ? [] : [`  p { margin-bottom: 1.1em !important; }`]),
        `  h1, h2, p.ream-heading { font-size: ${px(30 * f)} !important; }`,
        `  h3 { font-size: ${px(23 * f)} !important; }`,
        `  h4, h5, h6 { font-size: ${px(19 * f)} !important; }`,
        `}`
      );
    }

    if (p.spacing !== DEFAULTS.spacing) {
      out.push(`${TEXT} { line-height: ${SPACINGS[p.spacing]} !important; }`);
    }

    if (p.width !== DEFAULTS.width) {
      const side = ([measure, min]) => `max(${min}px, calc((100% - ${measure}em) / 2))`;
      const w = WIDTHS[p.width];
      out.push(
        `body { padding-left: ${side(w.phone)} !important; padding-right: ${side(w.phone)} !important; }`,
        `@media (min-width: 768px) {`,
        `  body { padding-left: ${side(w.wide)} !important; padding-right: ${side(w.wide)} !important; }`,
        `}`
      );
    }

    if (p.paragraphs === "indented" && !own) {
      // Book-style: no gap, a first-line indent — except where a paragraph
      // opens the chapter or follows a heading or a break.
      out.push(
        `p { text-indent: 1.5em !important; margin-bottom: 0 !important; }`,
        `p:first-child, h1 + p, h2 + p, h3 + p, h4 + p, h5 + p, h6 + p, hr + p, p.ream-heading, p.ream-heading + p { text-indent: 0 !important; }`
      );
    }

    if (p.justify && !own) {
      out.push(`body, p, li, blockquote { text-align: justify !important; }`);
    }

    if (p.hyphenate) {
      out.push(
        `body, p, li, blockquote { -webkit-hyphens: auto !important; hyphens: auto !important; }`,
        `h1, h2, h3, h4, h5, h6, p.ream-heading { -webkit-hyphens: manual !important; hyphens: manual !important; }`
      );
    }
  }

  if (p.theme !== DEFAULTS.theme) out.push(...colorCss(PALETTES[p.theme]));

  return out.join("\n");
}

function colorCss(c) {
  return [
    // `html:root` outranks the rendition's critical dark background rule.
    `html:root, html:root body { background: ${c.page} !important; }`,
    `${TEXT} { color: ${c.text} !important; }`,
    `${HEADINGS} { color: ${c.heading} !important; }`,
    `a { color: ${c.link} !important; }`,
    `hr { border-top-color: ${c.rule} !important; }`,
    `::selection { background: ${c.selection}; color: ${c.heading}; }`,
    `.chapter-end__label { color: ${c.label} !important; }`,
    `.chapter-end__label::before, .chapter-end__label::after { background: ${c.rule} !important; }`,
    `.chapter-end .cn-card { border-color: ${c.cardBorder} !important; }`,
    `.chapter-end .cn-card:hover { background: ${c.cardHover} !important; border-color: ${c.rule} !important; }`,
    `.chapter-end .cn-card:active { background: ${c.cardHover} !important; }`,
    `.chapter-end .cn-card__kicker { color: ${c.kicker} !important; }`,
    `.chapter-end .cn-card__num { color: ${c.num} !important; }`,
    `.chapter-end .cn-card__title { color: ${c.heading} !important; }`,
    `.chapter-end .cn-card__chev { color: ${c.chev} !important; }`,
    `.chapter-end .cn-card:hover .cn-card__chev { color: ${c.link} !important; }`,
    `.chapter-end .vol-boundary__lead, .chapter-end .vol-boundary__back { color: ${c.lead} !important; }`,
    `.chapter-end .vol-boundary__back:hover { color: ${c.heading} !important; }`,
    `.chapter-end .vol-boundary__go, .chapter-end .vol-boundary__go:hover { background: ${c.link} !important; color: ${c.goText} !important; }`,
    // Proofreading marks (src/proof.js) — the dark page's read fine on black.
    ...(c.proof ? [`:root { --ream-proof: ${c.proof}; --ream-done: ${c.done}; --ream-del: ${c.del}; }`] : []),
  ];
}

// ---- How a PDF's pages are laid out ----------------------------------------
// Kept with the other UI prefs as ui.pdfView (undefined at the defaults):
// trim each page's blank margins, the
// "fitted" scale a page opens at (and that zoom 1, a double tap back out and
// the 0 key return to), and the space around the pages. src/pdf.js lays the
// pages out from it; the page colours stay in ui.pdfPages.
export const PDF_FITS = ["width", "page"];
// Space around the pages, in CSS px: between two pages (`gap`), above the
// first (`top`), and beside a fitted page — on a phone (< 640px) / wider.
// "small" is the gutter PDFs always had.
export const PDF_GAPS = {
  none: { gap: 0, top: 0, side: [0, 0] },
  small: { gap: 10, top: 8, side: [6, 24] },
  large: { gap: 28, top: 20, side: [14, 40] },
};
// Trimmed margins are Ream's default (since v0.1.189); the untrimmed layout
// PDFs always had before is PDF_LEGACY_VIEW, the one saved pixel offsets were
// measured in.
export const PDF_VIEW_DEFAULTS = Object.freeze({ trim: true, fit: "width", gap: "small" });
export const PDF_LEGACY_VIEW = Object.freeze({ trim: false, fit: "width", gap: "small" });

export function normalizePdfView(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const D = PDF_VIEW_DEFAULTS;
  return {
    trim: typeof v.trim === "boolean" ? v.trim : D.trim,
    fit: PDF_FITS.includes(v.fit) ? v.fit : D.fit,
    gap: Object.hasOwn(PDF_GAPS, v.gap) ? v.gap : D.gap,
  };
}
export const isDefaultPdfView = (v) => {
  const n = normalizePdfView(v);
  return Object.keys(PDF_VIEW_DEFAULTS).every((k) => n[k] === PDF_VIEW_DEFAULTS[k]);
};
/** The untrimmed layout PDFs had before any of these settings. */
export const isLegacyPdfView = (v) => {
  const n = normalizePdfView(v);
  return Object.keys(PDF_LEGACY_VIEW).every((k) => n[k] === PDF_LEGACY_VIEW[k]);
};
