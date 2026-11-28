// -------------------------------------------------------------------------
// How a PDF's pages are laid out, the pure part: finding each page's printed
// area (to trim its blank margins), choosing one steady crop for the whole
// book, the "fitted" page width, and converting a reading spot between the
// whole page (how spots are saved) and the part of it on screen. src/pdf.js
// does the drawing; everything here is a plain function of plain data,
// unit-tested in test/pdf-view.test.js.
//
// Boxes and crops are fractions of the page: { x, y, w, h }, 0–1, from the
// page's top-left corner.
// -------------------------------------------------------------------------

/** The whole page — no trim. */
export const FULL = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });
/** The smallest crop, as a fraction of the page's width and of its height. */
export const MIN_CROP = 0.4;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const right = (b) => b.x + b.w;
const bottom = (b) => b.y + b.h;
const box = (x0, y0, x1, y1) => ({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---- Finding the printed area ------------------------------------------------
// The page drawn small (as printed, RGBA, `w` × `h` pixels). The paper is the
// border's colour (its median: white, or a scan's cream or grey); ink is any
// pixel clearly off it (`tolerance`, 0–255 on the furthest channel), so the
// faint speckle of a scan or a near-white tint doesn't count. A row or column
// needs `minInk` such pixels before it counts as printed — a lone speck of dust
// never stretches the box.
export function inkBox(data, w, h, { tolerance = 48, minInk = 2 } = {}) {
  if (!data || w < 3 || h < 3 || data.length < w * h * 4) return null;
  const at = (x, y) => (y * w + x) * 4;
  const border = [[], [], []];
  const take = (x, y) => {
    const i = at(x, y);
    for (let c = 0; c < 3; c++) border[c].push(data[i + c]);
  };
  for (let x = 0; x < w; x++) (take(x, 0), take(x, h - 1));
  for (let y = 1; y < h - 1; y++) (take(0, y), take(w - 1, y));
  const bg = border.map(median);
  const rows = new Uint32Array(h);
  const cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = at(x, y);
      // Transparent pixels are paper (a canvas PDF.js didn't paint).
      if (data[i + 3] < 128) continue;
      const d = Math.max(
        Math.abs(data[i] - bg[0]),
        Math.abs(data[i + 1] - bg[1]),
        Math.abs(data[i + 2] - bg[2])
      );
      if (d > tolerance) {
        rows[y]++;
        cols[x]++;
      }
    }
  }
  const first = (a) => a.findIndex((n) => n >= minInk);
  const last = (a) => a.length - 1 - [...a].reverse().findIndex((n) => n >= minInk);
  const y0 = first(rows);
  const x0 = first(cols);
  if (y0 < 0 || x0 < 0) return null; // a blank page
  return box(x0 / w, y0 / h, (last(cols) + 1) / w, (last(rows) + 1) / h);
}

// A safety margin around a box: `pad` of the page's width on every side (the
// same distance across and down — `aspect` is the page's height / width),
// held inside the page.
export function padBox(b, pad, aspect = 1) {
  if (!b) return null;
  const py = pad / (aspect || 1);
  return box(clamp01(b.x - pad), clamp01(b.y - py), clamp01(right(b) + pad), clamp01(bottom(b) + py));
}

export function unionBox(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return box(
    Math.min(a.x, b.x),
    Math.min(a.y, b.y),
    Math.max(right(a), right(b)),
    Math.max(bottom(a), bottom(b))
  );
}

const contains = (outer, inner, eps = 1e-6) =>
  inner.x >= outer.x - eps &&
  inner.y >= outer.y - eps &&
  right(inner) <= right(outer) + eps &&
  bottom(inner) <= bottom(outer) + eps;

// ---- One steady crop for the book ---------------------------------------------
// Trimmed page by page, the text column would jump about — a short last page,
// a chapter opening lower down, a page number missing. So the book gets one
// "typical" printed area, worked out from a spread of sample pages: each edge's
// median, then the union of the pages that agree with it (within `tolerance`
// of the page) — a full-bleed picture or a fold-out never widens everyone's
// crop. Odd and even pages get one each (a printed book's margins mirror),
// grown to the same size, so the text is the same size on both.
export function typicalBox(boxes, tolerance = 0.08) {
  const list = (boxes || []).filter(Boolean);
  if (!list.length) return null;
  const m = {
    x0: median(list.map((b) => b.x)),
    y0: median(list.map((b) => b.y)),
    x1: median(list.map(right)),
    y1: median(list.map(bottom)),
  };
  const agree = list.filter(
    (b) =>
      Math.abs(b.x - m.x0) <= tolerance &&
      Math.abs(b.y - m.y0) <= tolerance &&
      Math.abs(right(b) - m.x1) <= tolerance &&
      Math.abs(bottom(b) - m.y1) <= tolerance
  );
  return (agree.length ? agree : list).reduce(unionBox, null);
}

// Widen a box to `w` × `h` about its own centre, kept inside the page.
function grow(b, w, h) {
  const fit = (start, size, want) => {
    const s = Math.min(1, want);
    return Math.min(Math.max(0, start - (s - size) / 2), 1 - s);
  };
  return { x: fit(b.x, b.w, w), y: fit(b.y, b.h, h), w: Math.min(1, w), h: Math.min(1, h) };
}

/**
 * The typical crop for odd and for even pages, from sampled pages
 * ([{ n, box }], a box padded already, or null for a blank page): { odd, even },
 * the same size, or null when no sampled page had anything on it.
 */
export function typicalCrops(samples) {
  const of = (odd) => typicalBox((samples || []).filter((s) => s.n % 2 === (odd ? 1 : 0)).map((s) => s.box));
  let odd = of(true);
  let even = of(false);
  if (!odd && !even) return null;
  odd ||= even;
  even ||= odd;
  const w = Math.max(odd.w, even.w);
  const h = Math.max(odd.h, even.h);
  return { odd: grow(odd, w, h), even: grow(even, w, h) };
}

/**
 * The crop a page is shown with, trimmed: the book's typical crop for its side,
 * widened to take in anything of the page's own (`own`, padded; undefined while
 * not looked at yet) that would fall outside it — trimming never hides
 * anything printed. A blank page isn't trimmed; nor is one whose crop would
 * leave nearly the whole page anyway.
 */
export function pageCrop(n, own, typical) {
  if (own === null) return FULL;
  const t = typical ? (n % 2 ? typical.odd : typical.even) : null;
  let c = t && own && !contains(t, own) ? unionBox(t, own) : t || own;
  if (!c || c.w <= 0 || c.h <= 0) return FULL;
  // Never more than 1 / MIN_CROP times the page: a page with next to nothing
  // on it isn't blown up to a word filling the screen.
  if (c.w < MIN_CROP || c.h < MIN_CROP) c = grow(c, Math.max(c.w, MIN_CROP), Math.max(c.h, MIN_CROP));
  if (c.w > 0.97 && c.h > 0.97) return FULL;
  return c;
}

/** Up to `pairs` facing pairs of pages spread through the book (every page of a short one). */
export function samplePages(numPages, pairs = 5) {
  const n = Math.max(0, numPages | 0);
  if (n <= pairs * 2) return Array.from({ length: n }, (_, i) => i + 1);
  const out = new Set();
  for (let k = 0; k < pairs; k++) {
    const p = Math.round(1 + ((n - 2) * (k + 0.5)) / pairs);
    out.add(p);
    out.add(p + 1);
  }
  return [...out].sort((a, b) => a - b);
}

// ---- Reading spots ---------------------------------------------------------
// A spot is saved as a page and how far down the WHOLE page (lib/pdf.js
// pdfPos), so it means the same line with the margins trimmed or not. These
// convert between that and how far down the part on screen (the crop).
export const toPageFrac = (crop, local) => (crop || FULL).y + clamp01(local) * (crop || FULL).h;
export const toCropFrac = (crop, frac) => {
  const c = crop || FULL;
  return c.h > 0 ? clamp01((frac - c.y) / c.h) : 0;
};

// ---- The fitted size ---------------------------------------------------------
/**
 * The width a page is drawn at when "fitted" (zoom 1): the screen's width less
 * the gutters (`side`), never past `max`; for "page", also short enough that
 * the whole page (`ratio`: its height / width, as shown) fits the screen's
 * height with the space above and below it (`top`).
 */
export function fittedWidth({ width, height, side = 0, top = 0, ratio = 1, fit = "width", max = Infinity }) {
  let w = Math.min(width - 2 * side, max);
  if (fit === "page" && ratio > 0 && height > 0) w = Math.min(w, (height - 2 * top) / ratio);
  return Math.max(40, Math.floor(w));
}

/**
 * The page shape to fit a whole page of: the tallest of the pages shaped like
 * most of them (within 25 % of the median) — one fold-out doesn't shrink every
 * other page.
 */
export function fitRatio(ratios) {
  const list = (ratios || []).filter((r) => r > 0);
  if (!list.length) return 1;
  const m = median(list);
  return Math.max(...list.filter((r) => r <= m * 1.25 && r >= m / 1.25));
}
