import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  DEFAULTS,
  SIZES,
  THEMES,
  FONTS,
  PALETTES,
  normalizePrefs,
  isDefault,
  stepSize,
  prefsCss,
  themeCss,
  layoutKey,
  normalizeAwake,
  isLegacyPdfView,
  textSelectOn,
  SELECT_OFF_CSS,
  awakeMs,
  pdfPageColors,
  PDF_VIEW_DEFAULTS,
  PDF_GAPS,
  normalizePdfView,
  isDefaultPdfView,
  fontFaces,
  withoutFaces,
  primaryFamily,
} from "../src/lib/reader-prefs.js";

const THEME = readFileSync(new URL("../src/reader-theme.css", import.meta.url), "utf8");
const css = (change, opts) => prefsCss({ ...DEFAULTS, ...change }, opts);

describe("reader prefs: defaults", () => {
  it("are today's look and add no CSS at all", () => {
    expect(prefsCss(DEFAULTS)).toBe("");
    expect(prefsCss(undefined)).toBe("");
    expect(prefsCss({})).toBe("");
    expect(prefsCss(DEFAULTS, { colorsOnly: true })).toBe("");
    expect(isDefault(normalizePrefs(undefined))).toBe(true);
  });

  it("leave the theme exactly as it is", () => {
    expect(themeCss(THEME, DEFAULTS)).toBe(THEME);
    expect(themeCss(THEME, undefined)).toBe(THEME);
  });

  it("measure in the default layout key, so old saved spots still match", () => {
    expect(layoutKey(DEFAULTS)).toBe("");
    expect(layoutKey(undefined)).toBe("");
  });
});

describe("reader prefs: cleaning", () => {
  it("cleans unknown or stale values back to the defaults", () => {
    expect(
      normalizePrefs({
        size: 103,
        spacing: "huge",
        theme: "neon",
        font: "comic",
        weight: 900,
        width: "huge",
        paragraphs: "both",
        justify: "yes",
        hyphenate: 1,
        original: "true",
      })
    ).toEqual(DEFAULTS);
  });

  it("keeps every valid value", () => {
    const all = {
      theme: "sepia",
      font: "literata",
      size: 120,
      weight: "bold",
      spacing: "relaxed",
      width: "narrow",
      paragraphs: "indented",
      justify: true,
      hyphenate: true,
      original: true,
    };
    expect(normalizePrefs(all)).toEqual(all);
    expect(isDefault(all)).toBe(false);
  });

  it("knows every theme and font", () => {
    expect(THEMES).toEqual(["dark", "sepia", "light", "black"]);
    expect(Object.keys(FONTS)).toEqual([
      "noto",
      "spectral",
      "merriweather",
      "literata",
      "inter",
      "legible",
      "system",
    ]);
    expect(FONTS.legible.label).toBe("Legible");
  });

  it("every serif falls back to the bundled Noto Serif, never an unbundled face", () => {
    for (const [k, f] of Object.entries(FONTS)) {
      if (k === "system") continue; // the device's own face, by design
      expect(f.stack, k).not.toMatch(/Georgia/);
      if (f.stack.endsWith("serif") && !f.stack.endsWith("sans-serif"))
        expect(f.stack, k).toContain('"Noto Serif"');
    }
  });

  it('a setting saved as "georgia" (before Noto Serif) reads as the default', () => {
    expect(normalizePrefs({ font: "georgia" }).font).toBe("noto");
    expect(DEFAULTS.font).toBe("noto");
    expect(isDefault(normalizePrefs({ font: "georgia" }))).toBe(true);
  });
});

describe("reader prefs: size", () => {
  it("steps the size ladder and holds at its ends", () => {
    expect(stepSize(100, 1)).toBe(110);
    expect(stepSize(100, -1)).toBe(90);
    expect(stepSize(SIZES[0], -1)).toBe(SIZES[0]);
    expect(stepSize(SIZES.at(-1), 1)).toBe(SIZES.at(-1));
    expect(stepSize(7, 1)).toBe(110); // unknown → from the default
  });

  it("scales the theme's px sizes, phone and wide", () => {
    const out = css({ size: 120 });
    expect(out).toContain("body { font-size: 22.2px !important; }");
    expect(out).toContain("body { font-size: 24px !important; }");
    expect(out).toContain("p { margin-bottom: 24px !important; }");
    expect(out).not.toContain("line-height");
    expect(out).not.toContain("background");
  });
});

describe("reader prefs: text", () => {
  it("only spacing → only line-height", () => {
    expect(css({ spacing: "compact" })).toBe(
      "body, p, div, span, li, td, th, blockquote { line-height: 1.55 !important; }"
    );
    expect(css({ spacing: "relaxed" })).toContain("line-height: 2.05");
  });

  it("a typeface swaps the theme's one face variable", () => {
    expect(css({ font: "literata" })).toBe(':root { --reader-serif: "Literata", "Noto Serif", serif; }');
    expect(css({ font: "spectral" })).toContain('"Spectral"');
    expect(css({ font: "merriweather" })).toContain('"Merriweather"');
    expect(css({ font: "inter" })).toContain('"Inter", system-ui');
    expect(css({ font: "legible" })).toContain('"Atkinson Hyperlegible Next"');
    expect(css({ font: "system" })).toBe(
      ':root { --reader-serif: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }'
    );
  });

  it("every self-hosted face is declared in the theme", () => {
    for (const fam of ["Spectral", "Merriweather", "Literata", "Inter", "Atkinson Hyperlegible Next"]) {
      expect(THEME).toContain(`font-family: "${fam}"`);
    }
    // Bold text in Spectral has its own cut.
    expect(THEME).toContain("Spectral-600.woff2");
  });

  it("weights: body and headings", () => {
    expect(css({ weight: "regular" })).toContain("body, p { font-weight: 400 !important; }");
    const bold = css({ weight: "bold" });
    expect(bold).toContain("body, p { font-weight: 600 !important; }");
    expect(bold).toContain("p.ream-heading { font-weight: 700 !important; }");
  });
});

describe("reader prefs: page", () => {
  it("width changes only the column's side padding, phone and wide", () => {
    const narrow = css({ width: "narrow" });
    expect(narrow).toContain("padding-left: max(40px, calc((100% - 28em) / 2)) !important");
    expect(narrow).toContain("padding-right: max(64px, calc((100% - 29em) / 2)) !important");
    expect(narrow).not.toMatch(/padding:|padding-top|padding-bottom/);
    expect(css({ width: "wide" })).toContain("max(16px, calc((100% - 40em) / 2))");
  });

  it("indented paragraphs: no gap, a first-line indent, none after a heading", () => {
    const out = css({ paragraphs: "indented" });
    expect(out).toContain("p { text-indent: 1.5em !important; margin-bottom: 0 !important; }");
    expect(out).toContain("h2 + p");
    // …and they win over the size's paragraph gap.
    const both = css({ paragraphs: "indented", size: 120 });
    expect(both.indexOf("margin-bottom: 0")).toBeGreaterThan(both.indexOf("margin-bottom: 24px"));
  });

  it("justify and hyphenate", () => {
    expect(css({ justify: true })).toBe("body, p, li, blockquote { text-align: justify !important; }");
    const hy = css({ hyphenate: true });
    expect(hy).toContain("hyphens: auto !important");
    expect(hy).toContain("hyphens: manual !important"); // never in headings
  });

  it("keeping the book's formatting drops exactly the theme's book-format block", () => {
    const own = themeCss(THEME, { original: true });
    expect(own).not.toContain("@ream-book-format");
    expect(own).not.toContain("font-family: var(--reader-serif) !important;\n  text-align: left");
    expect(own).not.toContain("text-indent: 0 !important");
    // Colours, sizes, the page geometry and the end card stay.
    expect(own).toContain("background: #1f2129 !important");
    expect(own).toContain("font-size: 18.5px !important");
    expect(own).toContain("padding: 12px max(24px, calc((100% - 33em) / 2)) 72px !important");
    expect(own).toContain(".chapter-end .cn-card__title");
    expect(own.length).toBeLessThan(THEME.length);
  });

  it("…and then the settings stop overriding typeface, alignment, indents and gaps", () => {
    const out = css({
      original: true,
      font: "inter",
      paragraphs: "indented",
      justify: true,
      size: 120,
      theme: "sepia",
    });
    expect(out).not.toContain("--reader-serif");
    expect(out).not.toContain("text-indent");
    expect(out).not.toContain("justify");
    expect(out).not.toContain("margin-bottom");
    // Size and colours still apply.
    expect(out).toContain("font-size: 22.2px");
    expect(out).toContain(PALETTES.sepia.page);
  });
});

describe("reader prefs: themes", () => {
  it("each page theme recolours the page and the chapter-end card", () => {
    for (const [t, page, text, heading] of [
      ["light", "#f7f5f0", "#2d2f35", "#15171c"],
      ["sepia", "#f3e8d4", "#45382a", "#2a2017"],
      ["black", "#000000", "#b9bdc5", "#e8eaee"],
    ]) {
      const out = css({ theme: t });
      expect(out).toContain(`background: ${page} !important`);
      expect(out).toContain(`color: ${text} !important`);
      expect(out).toContain(`p.ream-heading { color: ${heading} !important; }`);
      expect(out).toContain(".chapter-end .cn-card");
      expect(out).not.toContain("font-size");
      expect(out).not.toContain("font-weight"); // the weight is its own setting
    }
  });

  it("paper themes darken the proofreading marks; black keeps the dark page's", () => {
    expect(css({ theme: "light" })).toContain(`--ream-proof: ${PALETTES.light.proof};`);
    expect(css({ theme: "sepia" })).toContain(`--ream-done: ${PALETTES.sepia.done};`);
    expect(css({ theme: "black" })).not.toContain("--ream-proof");
  });

  it("a PDF's end card takes the colours only", () => {
    const out = css({ theme: "sepia", size: 150, font: "inter", spacing: "relaxed" }, { colorsOnly: true });
    expect(out).toContain("#f3e8d4");
    expect(out).not.toMatch(/font-size|line-height|--reader-serif/);
  });

  it("PDF pages redraw in the theme's paper and ink", () => {
    expect(pdfPageColors("dark")).toEqual({ background: "#23262f", foreground: "#c9ced6" });
    expect(pdfPageColors("sepia").foreground).toBe("#45382a");
    expect(pdfPageColors("nope")).toEqual(pdfPageColors("dark"));
  });
});

describe("reader prefs: layout key", () => {
  it("colours alone keep the layout (and saved spots) as they are", () => {
    expect(layoutKey({ theme: "black" })).toBe("");
  });

  it("anything that moves text gives a new key", () => {
    const keys = new Set(
      [
        { font: "inter" },
        { size: 120 },
        { weight: "bold" },
        { spacing: "compact" },
        { width: "wide" },
        { paragraphs: "indented" },
        { justify: true },
        { hyphenate: true },
        { original: true },
      ].map(layoutKey)
    );
    expect(keys.size).toBe(9);
    expect(keys.has("")).toBe(false);
  });
});

describe("keep the screen awake", () => {
  it("2 / 5 / 10 minutes or always; 5 by default", () => {
    expect(normalizeAwake(undefined)).toBe("5");
    expect(normalizeAwake("7")).toBe("5");
    expect(awakeMs(undefined)).toBe(5 * 60 * 1000);
    expect(awakeMs("2")).toBe(2 * 60 * 1000);
    expect(awakeMs(10)).toBe(10 * 60 * 1000);
    expect(awakeMs("always")).toBe(Infinity);
  });
});

describe("reader prefs: the PDF page view", () => {
  it("defaults to trimmed margins, fit width, the original gutter", () => {
    expect(normalizePdfView(undefined)).toEqual(PDF_VIEW_DEFAULTS);
    expect(PDF_VIEW_DEFAULTS).toEqual({ trim: true, fit: "width", gap: "small" });
    expect(PDF_GAPS.small).toEqual({ gap: 10, top: 8, side: [6, 24] });
    expect(isDefaultPdfView(undefined)).toBe(true);
    // The untrimmed layout PDFs first had — the one saved offsets were measured in.
    expect(isLegacyPdfView(undefined)).toBe(false);
    expect(isLegacyPdfView({ trim: false })).toBe(true);
    expect(isLegacyPdfView({ trim: false, gap: "large" })).toBe(false);
  });

  it("keeps a stored choice to leave the margins", () => {
    expect(normalizePdfView({ trim: false }).trim).toBe(false);
    expect(isDefaultPdfView({ trim: false })).toBe(false);
    expect(normalizePdfView({ gap: "large" }).trim).toBe(true);
  });

  it("cleans a stored view: anything unknown falls back", () => {
    expect(normalizePdfView({ trim: "yes", fit: "zoom", gap: 7 })).toEqual(PDF_VIEW_DEFAULTS);
    expect(normalizePdfView("junk")).toEqual(PDF_VIEW_DEFAULTS);
    expect(normalizePdfView({ trim: true, fit: "page", gap: "none", extra: 1 })).toEqual({
      trim: true,
      fit: "page",
      gap: "none",
    });
    expect(isDefaultPdfView({ gap: "large" })).toBe(false);
    expect(isDefaultPdfView({ gap: "toString" })).toBe(true);
  });
});

describe("reader prefs: the theme's faces", () => {
  const faces = fontFaces(THEME);

  it("reads every @font-face rule of the theme", () => {
    expect(faces.length).toBe((THEME.match(/@font-face/g) || []).length);
    expect(faces.find((f) => f.url.endsWith("NotoSerif-Regular.woff2"))).toEqual({
      family: "Noto Serif",
      url: "/fonts/NotoSerif-Regular.woff2",
      weight: "400",
      style: "normal",
      unicodeRange: "U+0-10FFFF",
      display: "block",
    });
    const inter = faces.find((f) => f.url.endsWith("Inter-var.woff2"));
    expect(inter.weight).toBe("200 900");
    expect(inter.unicodeRange).toMatch(/^U\+0000-00FF, /);
  });

  it("every typeface choice but System reads in a face the theme declares", () => {
    for (const font of Object.keys(FONTS)) {
      const family = primaryFamily(font);
      if (font === "system") expect(family).toBeNull();
      else
        expect(
          faces.some((f) => f.family === family),
          font
        ).toBe(true);
    }
    expect(primaryFamily(DEFAULTS.font)).toBe("Noto Serif");
    expect(primaryFamily("georgia")).toBe("Noto Serif");
  });

  it("leaves out one family's rules and nothing else", () => {
    const out = withoutFaces(THEME, "Spectral");
    expect(fontFaces(out).some((f) => f.family === "Spectral")).toBe(false);
    expect(fontFaces(out).length).toBe(faces.filter((f) => f.family !== "Spectral").length);
    // The rest of the theme is untouched.
    expect(out.replace(/\s+/g, "")).toBe(
      THEME.replace(/@font-face\s*\{[^}]*Spectral[^}]*\}/g, "").replace(/\s+/g, "")
    );
  });
});

describe("reader prefs: text selection", () => {
  it("is on unless switched off", () => {
    expect(textSelectOn(undefined)).toBe(true);
    expect(textSelectOn("junk")).toBe(true);
    expect(textSelectOn("off")).toBe(false);
  });
  it("off, nothing in the chapter can be selected or long-pressed", () => {
    expect(SELECT_OFF_CSS).toContain("user-select: none !important");
    expect(SELECT_OFF_CSS).toContain("-webkit-user-select: none !important");
    expect(SELECT_OFF_CSS).toContain("-webkit-touch-callout: none !important");
  });
});
