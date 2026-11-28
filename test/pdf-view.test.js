import { describe, it, expect } from "vitest";
import {
  FULL,
  MIN_CROP,
  inkBox,
  padBox,
  unionBox,
  typicalBox,
  typicalCrops,
  pageCrop,
  samplePages,
  toPageFrac,
  toCropFrac,
  fittedWidth,
  fitRatio,
} from "../src/lib/pdf-view.js";
import { makeSamplePdf, breakLines, textWidth } from "../src/lib/sample-pdf.js";

// A w × h RGBA page of `paper`, with rectangles [x0, y0, x1, y1] of `ink`.
function page(w, h, rects = [], { paper = [255, 255, 255], ink = [20, 20, 20] } = {}) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([...paper, 255], i * 4);
  for (const [x0, y0, x1, y1] of rects)
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set([...ink, 255], (y * w + x) * 4);
  return d;
}
const close = (b, want) => {
  for (const k of ["x", "y", "w", "h"]) expect(b[k]).toBeCloseTo(want[k], 5);
};

describe("pdf view: finding the printed area", () => {
  it("boxes the ink, as fractions of the page", () => {
    const b = inkBox(page(100, 200, [[20, 30, 80, 170]]), 100, 200);
    close(b, { x: 0.2, y: 0.15, w: 0.6, h: 0.7 });
  });

  it("a blank page has no box", () => {
    expect(inkBox(page(50, 50), 50, 50)).toBeNull();
    expect(inkBox(null, 50, 50)).toBeNull();
    expect(inkBox(new Uint8ClampedArray(10), 50, 50)).toBeNull();
  });

  it("ignores near-white tint and lone specks", () => {
    const d = page(100, 100, [[30, 30, 70, 70]]);
    // A faint tint across the top (a scan's shading) and one dark speck.
    for (let x = 0; x < 100; x++) d.set([236, 236, 230, 255], (5 * 100 + x) * 4);
    d.set([0, 0, 0, 255], (95 * 100 + 95) * 4);
    close(inkBox(d, 100, 100), { x: 0.3, y: 0.3, w: 0.4, h: 0.4 });
  });

  it("takes the paper's colour from the border (a cream scan)", () => {
    const d = page(80, 80, [[10, 20, 70, 60]], { paper: [235, 222, 196], ink: [70, 55, 40] });
    close(inkBox(d, 80, 80), { x: 0.125, y: 0.25, w: 0.75, h: 0.5 });
  });

  it("pads a box by the same distance across and down, inside the page", () => {
    // A page twice as tall as wide: 0.05 of the width is 0.025 of the height.
    close(padBox({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, 0.05, 2), { x: 0.15, y: 0.175, w: 0.7, h: 0.65 });
    close(padBox({ x: 0.01, y: 0.01, w: 0.98, h: 0.98 }, 0.05), FULL);
    expect(padBox(null, 0.05)).toBeNull();
  });

  it("unites boxes", () => {
    close(unionBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.3 }, { x: 0.3, y: 0.1, w: 0.5, h: 0.2 }), {
      x: 0.1,
      y: 0.1,
      w: 0.7,
      h: 0.4,
    });
    expect(unionBox(null, null)).toBeNull();
  });
});

describe("pdf view: one steady crop", () => {
  const text = { x: 0.15, y: 0.1, w: 0.7, h: 0.8 };

  it("a full-bleed page doesn't widen the book's crop", () => {
    const t = typicalBox([text, text, { ...text, h: 0.4 }, FULL, text]);
    close(t, text);
  });

  it("odd and even pages get mirrored crops of one size", () => {
    const odd = { x: 0.2, y: 0.1, w: 0.65, h: 0.8 };
    const even = { x: 0.1, y: 0.1, w: 0.6, h: 0.78 };
    const t = typicalCrops([
      { n: 1, box: odd },
      { n: 2, box: even },
      { n: 3, box: odd },
      { n: 4, box: even },
    ]);
    expect(t.odd.w).toBeCloseTo(0.65);
    expect(t.even.w).toBeCloseTo(0.65);
    expect(t.odd.h).toBeCloseTo(0.8);
    expect(t.even.h).toBeCloseTo(0.8);
    expect(t.odd.x).toBeCloseTo(0.2);
    expect(t.even.x).toBeCloseTo(0.075); // widened about its own centre
  });

  it("with nothing printed anywhere there's no typical crop; one side lends the other", () => {
    expect(typicalCrops([{ n: 1, box: null }])).toBeNull();
    expect(typicalCrops([])).toBeNull();
    const t = typicalCrops([{ n: 1, box: text }]);
    close(t.even, text);
  });

  it("a page shows the typical crop, widened for anything of its own outside it", () => {
    const typical = { odd: text, even: text };
    close(pageCrop(3, undefined, typical), text); // not looked at yet
    close(pageCrop(3, { x: 0.3, y: 0.2, w: 0.2, h: 0.2 }, typical), text); // inside it
    close(pageCrop(4, { x: 0.05, y: 0.3, w: 0.5, h: 0.2 }, typical), { x: 0.05, y: 0.1, w: 0.8, h: 0.8 });
  });

  it("a blank page, or one printed nearly edge to edge, isn't trimmed", () => {
    expect(pageCrop(2, null, { odd: text, even: text })).toBe(FULL);
    expect(pageCrop(2, { x: 0.01, y: 0.01, w: 0.98, h: 0.98 }, null)).toBe(FULL);
    expect(pageCrop(2, undefined, null)).toBe(FULL);
  });

  it("never blows a near-empty page up past 1 / MIN_CROP", () => {
    const c = pageCrop(1, { x: 0.1, y: 0.1, w: 0.2, h: 0.05 }, null);
    expect(c.w).toBeCloseTo(MIN_CROP);
    expect(c.h).toBeCloseTo(MIN_CROP);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
  });

  it("samples facing pairs spread through the book", () => {
    expect(samplePages(3)).toEqual([1, 2, 3]);
    expect(samplePages(0)).toEqual([]);
    const s = samplePages(300);
    expect(s.length).toBe(10);
    expect(s.filter((n) => n % 2).length).toBe(5);
    expect(Math.min(...s)).toBeGreaterThan(1);
    expect(Math.max(...s)).toBeLessThanOrEqual(300);
  });
});

describe("pdf view: reading spots", () => {
  const crop = { x: 0.1, y: 0.2, w: 0.7, h: 0.6 };

  it("are the same line of the whole page, trimmed or not", () => {
    for (const local of [0, 0.25, 0.5, 1])
      expect(toCropFrac(crop, toPageFrac(crop, local))).toBeCloseTo(local);
    expect(toPageFrac(crop, 0)).toBeCloseTo(0.2);
    expect(toPageFrac(crop, 1)).toBeCloseTo(0.8);
    expect(toPageFrac(FULL, 0.37)).toBeCloseTo(0.37);
    expect(toCropFrac(undefined, 0.37)).toBeCloseTo(0.37);
  });

  it("a spot in a trimmed-off margin lands at the crop's edge", () => {
    expect(toCropFrac(crop, 0.05)).toBe(0);
    expect(toCropFrac(crop, 0.95)).toBe(1);
  });
});

describe("pdf view: the fitted size", () => {
  const screen = { width: 400, height: 700, side: 6, top: 8, max: 920 };

  it("fit width is today's: the width less the gutters, held under the max", () => {
    expect(fittedWidth(screen)).toBe(388);
    expect(fittedWidth({ ...screen, width: 2000, side: 24 })).toBe(920);
    expect(fittedWidth({ ...screen, side: 0 })).toBe(400);
  });

  it("fit page also fits the whole page in the height", () => {
    // A tall page on a phone: the width is what limits it.
    expect(fittedWidth({ ...screen, fit: "page", ratio: 1.29 })).toBe(388);
    // A desktop: the height does.
    expect(
      fittedWidth({ width: 1200, height: 800, side: 24, top: 8, max: 920, fit: "page", ratio: 1.5 })
    ).toBe(522);
  });

  it("fits the page shape most pages share, the tallest of them", () => {
    expect(fitRatio([1.29, 1.3, 1.29, 3])).toBe(1.3);
    expect(fitRatio([])).toBe(1);
  });
});

describe("sample PDF", () => {
  it("breaks lines within the measure, indenting each paragraph after the first", () => {
    const lines = breakLines(["one two three four five six seven", "eight nine ten"], 60, 10);
    for (const l of lines) expect(l.indent + textWidth(l.text, 10)).toBeLessThanOrEqual(60);
    expect(lines[0].indent).toBe(0);
    expect(lines.find((l) => l.text.startsWith("eight")).indent).toBeGreaterThan(0);
    expect(lines.filter((l) => l.last).length).toBe(2);
  });

  it("is a well-formed PDF: every xref offset points at its object", () => {
    const para = "It was on a dreary night of November that I beheld the accomplishment of my toils. ".repeat(
      12
    );
    const bytes = makeSamplePdf({
      title: "T",
      head: "HEAD",
      chapter: "Chapter 1",
      paragraphs: [para, para, para],
    });
    const s = new TextDecoder().decode(bytes);
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(s)[1]);
    expect(s.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(s.slice(o, o + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
    expect(Number(/\/Count (\d+)/.exec(s)[1])).toBeGreaterThanOrEqual(2); // runs on over pages
    expect(s).toContain("(HEAD)"); // the running head, from page 2
  });
});
