// =========================================================================
// Ream's mark — five lines of text stacked like a ream of paper, ragged like
// the reading column, the current (bottom) line lit. Pure geometry, shared by
// the live marks (src/brand.js: the Library header, where the stack scrolls
// with the shelf, and the reader's menu button, where it scrolls with the
// chapter) and the generated home-screen icons (scripts/icons.mjs).
// =========================================================================

// Mark box in viewBox units: five bars of BAR height on a PITCH rhythm.
export const MARK_W = 120;
export const BAR = 14;
export const PITCH = 24;
export const MARK_H = 4 * PITCH + BAR; // 110

// [left inset, right inset] of each line, top → bottom. The first five are the
// logo at rest; the last two only ever scroll into view. Scrolling cycles
// through all seven, so the rest pose recurs every LINES.length lines.
const LINES = [
  [0, 0],
  [8, 0],
  [0, 4],
  [12, 0],
  [0, 0],
  [4, 0],
  [0, 10],
];

// Shade by vertical position: top (oldest line, dimmest) → bottom (current).
const SHADES = ["#343c48", "#454e5c", "#5b6472", "#8f98a6", "#eff1f5"];

const SLOTS = 6; // five visible lines + the one scrolling in

// a → b by f (0–1), for two #rrggbb colours.
function mix(a, b, f) {
  const ch = (hex, k) => parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16);
  return (
    "#" +
    [0, 1, 2]
      .map((k) =>
        Math.round(ch(a, k) + (ch(b, k) - ch(a, k)) * f)
          .toString(16)
          .padStart(2, "0")
      )
      .join("")
  );
}

function shade(pos) {
  const t = Math.max(0, Math.min(1, pos)) * (SHADES.length - 1);
  const i = Math.min(SHADES.length - 2, Math.floor(t));
  return mix(SHADES[i], SHADES[i + 1], t - i);
}

// The stack scrolled by `shift` lines (fractional and negative are fine):
// always SLOTS bars, top → bottom. Lines slide up through the box, fading out
// past the top edge and in past the bottom one; whatever spills outside the
// MARK_W × MARK_H box is meant to be clipped by the viewBox.
export function markBars(shift = 0) {
  const whole = Math.floor(shift);
  const frac = shift - whole;
  const n = LINES.length;
  const bars = [];
  for (let k = 0; k < SLOTS; k++) {
    const y = (k - frac) * PITCH;
    const pos = y / (4 * PITCH); // 0 = top slot, 1 = bottom slot
    const edge = pos < 0 ? 1 + pos * 4 : pos > 1 ? 1 - (pos - 1) * 4 : 1;
    const [l, r] = LINES[(((k + whole) % n) + n) % n];
    bars.push({ x: l, y, w: MARK_W - l - r, fill: shade(pos), opacity: Math.max(0, Math.min(1, edge)) });
  }
  return bars;
}

// The mark at rest as SVG markup (bare <rect>s in MARK_W × MARK_H units).
export function markSvg() {
  return markBars(0)
    .filter((b) => b.opacity > 0)
    .map(
      (b) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${BAR}" rx="${BAR / 2}" fill="${b.fill}"/>`
    )
    .join("");
}

// -------------------------------------------------------------------------
// Moments — short animations played over the scroll-locked mark (brand.js).
// Each takes t from 0 to 1 and returns bars in the markBars shape.
// -------------------------------------------------------------------------
const clamp01 = (v) => Math.max(0, Math.min(1, v));
export const easeOut = (t) => 1 - (1 - t) ** 3;
export const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

// Launch: the five lines stack in from the top, each settling down into place
// as it fades in; the bottom line arrives dim and lights last.
export const LAUNCH_MS = 1100;
export function launchBars(t) {
  const ms = clamp01(t) * LAUNCH_MS;
  return markBars(0).map((b, i) => {
    if (i > 4) return b; // the slot below the logo, never shown at rest
    const e = easeOut(clamp01((ms - i * 110) / 300));
    const fill = i === 4 ? mix(SHADES[2], SHADES[4], clamp01((ms - 850) / 250)) : b.fill;
    return { ...b, y: b.y - 10 * (1 - e), fill, opacity: e };
  });
}

// Chapter done: a wave of light runs up the stack (bottom line first) and fades
// — every line read. Drawn over the stack wherever the scroll has it.
export const DONE_MS = 900;
export function doneBars(shift, t) {
  return markBars(shift).map((b) => {
    const pos = clamp01(b.y / (4 * PITCH)); // 1 = bottom slot
    const glow = Math.sin(Math.PI * clamp01(clamp01(t) * 1.6 - (1 - pos) * 0.6));
    return { ...b, fill: mix(b.fill, SHADES[4], 0.75 * glow) };
  });
}

// Progress (importing a book): the lines draw in one after another, left to
// right; the bottom one stays dim until the job is done, then lights.
export function progressBars(p) {
  p = clamp01(p);
  return markBars(0).map((b, i) => {
    if (i > 4) return b;
    const f = clamp01(p * 5 - i);
    return { ...b, w: b.w * easeOut(f), opacity: f > 0 ? 1 : 0, fill: i === 4 && p < 1 ? SHADES[2] : b.fill };
  });
}

// Next chapter: the stack rolls forward from `from` to the new chapter's own
// position `to` — on by whole cycles of the rest pose, so it lands exactly
// where the scroll-locked mark would be, and always a visible roll (at least
// two lines). Returns the roll's end, which looks the same as `to`.
export function rollTarget(from, to) {
  const n = LINES.length;
  let end = to + n * Math.ceil((from - to) / n);
  if (end - from < 2) end += n;
  return end;
}
