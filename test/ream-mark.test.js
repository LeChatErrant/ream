import { describe, it, expect } from "vitest";
import { markBars, launchBars, doneBars, progressBars, rollTarget } from "../src/lib/ream-mark.js";

const rest = markBars(0);
const shown = (bars) => bars.filter((b) => b.opacity > 0);
// Bars rounded to what the svg draws (brand.js writes 2–3 decimals).
const drawn = (bars) =>
  bars.map((b) => ({ ...b, y: +b.y.toFixed(2), w: +b.w.toFixed(2), opacity: +b.opacity.toFixed(3) }));

describe("Ream mark moments", () => {
  it("launch starts empty and ends on exactly the logo", () => {
    expect(shown(launchBars(0))).toHaveLength(0);
    expect(launchBars(1)).toEqual(rest);
  });

  it("launch stacks the lines in from the top, the bottom one lit last", () => {
    const mid = launchBars(0.3);
    expect(mid[0].opacity).toBeGreaterThan(mid[3].opacity);
    expect(launchBars(0.7)[4].fill).not.toBe(rest[4].fill); // there, not lit yet
  });

  it("progress draws the lines in order and lights the bottom one only when done", () => {
    expect(shown(progressBars(0))).toHaveLength(0);
    const half = progressBars(0.5);
    expect(half[0].w).toBe(rest[0].w);
    expect(half[4].opacity).toBe(0);
    expect(progressBars(0.99)[4].fill).not.toBe(rest[4].fill);
    expect(progressBars(1)).toEqual(rest);
  });

  it("the chapter-done wave leaves the stack as it found it", () => {
    for (const s of [0, 2.4, 5.7]) {
      expect(doneBars(s, 0)).toEqual(markBars(s));
      expect(doneBars(s, 1)).toEqual(markBars(s));
    }
    expect(doneBars(0, 0.3)[3].fill).not.toBe(rest[3].fill); // lit up mid-wave
  });

  it("a chapter roll goes forward and lands on the new chapter's own pose", () => {
    for (const [from, to] of [
      [0, 0],
      [3.6, 0],
      [12.2, 0.4],
      [1.5, 6],
    ]) {
      const end = rollTarget(from, to);
      expect(end - from).toBeGreaterThanOrEqual(2);
      expect(drawn(markBars(end))).toEqual(drawn(markBars(to)));
    }
  });
});
