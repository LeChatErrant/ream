// =========================================================================
// SETTINGS screen — the reading settings, reached from the Library header.
// A live preview of the page sits pinned at the top (beside the list on a
// desktop) while the list scrolls: Theme · Text · Page · PDF · Screen. The
// bar's Reset brings back Ream's own look (and offers Undo until the next
// change).
//
// Everything here is global (one look for every book), kept with the other
// UI prefs: ui.readerPrefs (the page — src/lib/reader-prefs.js builds its
// CSS), ui.pdfPages (the PDF page colours, the same setting as the reader
// drawer's "Dark pages" switch) and ui.keepAwake (src/device.js).
//
// The preview renders exactly like the reader: a sample passage in an iframe
// styled with the real reader-theme.css plus the settings' generated CSS, at
// real size. The reader sizes its text up from 768px of *window* width; the
// preview pane can be narrower than the window, so its copy of the CSS has
// that one media query pinned to whatever the reader would use right now.
// =========================================================================
import { el, h } from "./dom.js";
import { ui, saveUi } from "./state.js";
import { go } from "./router.js";
import {
  READER_SETTINGS, THEMES, FONTS, SIZES, SPACINGS, PALETTES, AWAKE, DEFAULT_AWAKE,
  normalizePrefs, normalizeAwake, isDefault, stepSize, prefsCss, themeCss,
} from "./lib/reader-prefs.js";
import { READER_THEME_CSS, readerPrefs, pdfThemed, restyleReader } from "./readerprefs.js";

const THEME_LABEL = { dark: "Dark", sepia: "Sepia", light: "Light", black: "Black" };
const WEIGHT_LABEL = [["light", "Light", 300], ["regular", "Regular", 400], ["bold", "Bold", 600]];
const SPACING_LABEL = { compact: "Compact", normal: "Normal", relaxed: "Relaxed" };
const SPACING_GAP = { compact: 4, normal: 5.5, relaxed: 7 };
const WIDTH_LABEL = [["narrow", "Narrow", 8], ["normal", "Normal", 12], ["wide", "Wide", 16]];
const AWAKE_LABEL = { 2: "2 min", 5: "5 min", 10: "10 min", always: "Always" };

// Frankenstein (1818), the opening of Chapter 1 — public domain, the same text
// as the dev-seed copy (public/seed/frankenstein.epub).
const SAMPLE = [
  "I am by birth a Genevese, and my family is one of the most distinguished of that republic. My ancestors had been for many years counsellors and syndics, and my father had filled several public situations with honour and reputation. He was respected by all who knew him for his integrity and indefatigable attention to public business. He passed his younger days perpetually occupied by the affairs of his country; a variety of circumstances had prevented his marrying early, nor was it until the decline of life that he became a husband and the father of a family.",
  "As the circumstances of his marriage illustrate his character, I cannot refrain from relating them. One of his most intimate friends was a merchant who, from a flourishing state, fell, through numerous mischances, into poverty. This man, whose name was Beaufort, was of a proud and unbending disposition and could not bear to live in poverty and oblivion in the same country where he had formerly been distinguished for his rank and magnificence.",
  "Beaufort had taken effectual measures to conceal himself, and it was ten months before my father discovered his abode. Overjoyed at this discovery, he hastened to the house, which was situated in a mean street near the Reuss. But when he entered, misery and despair alone welcomed him.",
  "His daughter attended him with the greatest tenderness, but she saw with despair that their little fund was rapidly decreasing and that there was no other prospect of support. But Caroline Beaufort possessed a mind of an uncommon mould, and her courage rose to support her in her adversity.",
];
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
// The chapter, then the reader's own end-of-chapter card (reader.js builds
// the same markup), so the theme's card colours show too.
const PREVIEW_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style id="webnovel-theme"></style><style id="ream-reader-prefs"></style></head><body><h2>Chapter 1</h2>${SAMPLE.map((p) => `<p>${esc(p)}</p>`).join("")}<div class="chapter-end"><div class="chapter-end__label"><span class="chapter-end__label-text">End of chapter 1</span></div><div class="cn-card" role="presentation"><div class="cn-card__body"><div class="cn-card__kicker">Next chapter</div><div class="cn-card__main"><span class="cn-card__num">2</span><span class="cn-card__title">Chapter 2</span></div></div><span class="cn-card__chev">›</span></div></div></body></html>`;

// The reader's own size step (reader-theme.css), which the preview mirrors.
const READER_WIDE = matchMedia("(min-width: 768px)");

// ---- State ----------------------------------------------------------------
const awake = () => normalizeAwake(ui.keepAwake);
const allDefault = () => isDefault(readerPrefs()) && !pdfThemed() && awake() === DEFAULT_AWAKE;

function setPrefs(change) {
  const next = normalizePrefs({ ...readerPrefs(), ...change });
  ui.readerPrefs = isDefault(next) ? undefined : next;
  changed();
}
function setUi(key, value) {
  ui[key] = value;
  changed();
}
// What a reset replaced, offered back as Undo until the next change.
let undo = null;
function reset() {
  undo = { readerPrefs: ui.readerPrefs, pdfPages: ui.pdfPages, keepAwake: ui.keepAwake };
  ui.readerPrefs = undefined;
  ui.pdfPages = undefined;
  ui.keepAwake = undefined;
  changed(true);
}
function undoReset() {
  Object.assign(ui, undo);
  changed();
}
function changed(keepUndo = false) {
  if (!keepUndo) undo = null;
  saveUi();
  restyleReader(); // a no-op unless a book is open
  paintPreview();
  renderList();
}

// ---- Entry ----------------------------------------------------------------
export function mountSettingsButton() {
  el.libSettings.hidden = !READER_SETTINGS;
  el.libSettings.addEventListener("click", () => go({ route: "settings" }));
}

// ---- Screen ---------------------------------------------------------------
let frame = null;
let list = null;
let resetBtn = null;

/** Draw the Settings screen (the router, on entering the route). */
export function renderSettings() {
  if (!READER_SETTINGS) return go({ route: "library" });
  loadFaces();
  undo = null;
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
    resetBtn = h("button", { class: "set-reset", type: "button" });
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
        h("div", { class: "set-bar__end" }, resetBtn)
      ),
      h(
        "div",
        { class: "set-body" },
        // The page sits on the screen as an object of its own — a card on a
        // darker ground, tagged, fading out where the text runs on — so it
        // never reads as part of the list.
        h(
          "div",
          { class: "set-preview", "aria-label": "Preview of the page" },
          h(
            "div",
            { class: "set-preview__page" },
            frame,
            h("span", { class: "set-preview__fade", "aria-hidden": "true" }),
            h("span", { class: "set-preview__tag", "aria-hidden": "true" }, "Preview")
          )
        ),
        list
      )
    );
  }
  paintPreview();
  renderList();
  list.scrollTop = 0;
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

// The bar's Reset: dimmed while everything is Ream's own; Undo right after.
function paintReset() {
  const u = !!undo;
  resetBtn.textContent = u ? "Undo" : "Reset";
  resetBtn.setAttribute("aria-label", u ? "Undo the reset" : "Reset to Ream’s defaults");
  resetBtn.title = u ? "Bring back the settings you had" : "Back to Ream’s own look";
  resetBtn.disabled = !u && allDefault();
  resetBtn.onclick = u ? undoReset : reset;
}

// ---- The list -------------------------------------------------------------
function renderList() {
  if (!list) return;
  paintReset();
  const p = readerPrefs();
  const own = p.original;
  // Keep the scroll and the keyboard focus across the redraw.
  const scroll = list.scrollTop;
  const focusKey = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;

  const font = FONTS[p.font];
  // A face with no light cut: Light can't be had, and the default Light
  // shows as the Regular it really is.
  const noLight = !own && !font.light;
  const weight = noLight && p.weight === "light" ? "regular" : p.weight;
  list.replaceChildren(
    h(
      "div",
      { class: "set-content" },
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
                h("span", { class: "set-theme__aa", style: `font-family:${own ? FONTS.georgia.stack : font.stack}` }, "Aa"),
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
                  h("span", { style: `font-family:${f.stack}` }, f.label)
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
      section(
        "PDF",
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
              pdfThemed() ? "dark" : "original",
              (v) => setUi("pdfPages", v === "dark" ? "dark" : undefined)
            )
          )
        )
      ),
      section(
        "Screen",
        h(
          "div",
          { class: "set-card" },
          h(
            "div",
            { class: "set-row set-row--stack" },
            rowHead("Keep the screen awake", "While reading, after your last scroll or tap."),
            seg("Keep the screen awake", "awake", AWAKE.map((k) => [k, AWAKE_LABEL[k], AWAKE_LABEL[k]]), awake(), (v) => setUi("keepAwake", v === DEFAULT_AWAKE ? undefined : v))
          )
        )
      )
    )
  );

  list.scrollTop = scroll;
  if (focusKey) {
    const again = list.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
    (again && !again.disabled ? again : list.querySelector(".set-content"))?.focus?.();
  }
}

// ---- Pieces ---------------------------------------------------------------
const section = (label, ...kids) => h("section", { class: "set-section" }, h("h2", { class: "set-label" }, label), ...kids);

function rowHead(label, hint = null) {
  return h(
    "div",
    { class: "set-row__head" },
    h("span", { class: "set-row__label" }, label),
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
function toggle(label, key, on, flip, { hint = null, disabled = false } = {}) {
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
    rowHead(label, hint),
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
// Paragraphs: a gap between two blocks, or an indented first line.
const paraIcon = (indent) =>
  svgOf(
    indent
      ? '<path d="M8 6h11M5 10h14M5 14h14M8 18h11"/>'
      : '<path d="M5 5h14M5 9h10M5 15h14M5 19h10"/>'
  );
