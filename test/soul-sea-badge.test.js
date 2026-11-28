import { describe, it, expect } from "vitest";
import { soulSeaBadgeSvg } from "../src/lib/soul-sea-badge.js";

// Parse the suns (filled circles outside the mask) out of the badge markup.
const suns = (svg) =>
  [
    ...svg
      .replace(/<defs>.*<\/defs>/, "")
      .matchAll(
        /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="currentColor"(?: fill-opacity="([\d.]+)")?\/>/g
      ),
  ].map(([, x, y, r, o]) => ({ x: +x, y: +y, r: +r, o: o == null ? 1 : +o }));

describe("soulSeaBadgeSvg", () => {
  it("draws one sun per core, 1 to 7", () => {
    // One core: the sun plus the Memory on its orbit.
    expect(suns(soulSeaBadgeSvg(1))).toHaveLength(2);
    for (let n = 2; n <= 7; n++) expect(suns(soulSeaBadgeSvg(n))).toHaveLength(n);
    expect(suns(soulSeaBadgeSvg(9))).toHaveLength(7);
  });

  it("stays light: a thin, faint orbit", () => {
    const svg = soulSeaBadgeSvg(7);
    expect(+svg.match(/stroke-width="([\d.]+)"/)[1]).toBeLessThanOrEqual(1);
    expect(+svg.match(/stroke-opacity="([\d.]+)"/)[1]).toBeLessThanOrEqual(0.5);
  });

  it("draws far suns smaller and fainter than near ones", () => {
    for (const n of [3, 5, 7]) {
      const s = suns(soulSeaBadgeSvg(n));
      // Lower on screen = the near side of the tilted orbit.
      const near = s.reduce((a, b) => (b.y > a.y ? b : a));
      const far = s.reduce((a, b) => (b.y < a.y ? b : a));
      expect(far.r).toBeLessThan(near.r);
      expect(far.o).toBeLessThan(near.o);
      expect(near.r).toBeLessThan(2.25); // lighter than the old v0.1.150 suns
    }
  });
});
