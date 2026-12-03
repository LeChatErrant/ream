import { describe, it, expect } from "vitest";
import { statsOn } from "../src/lib/features.js";

describe("beta features: reading stats", () => {
  it("is off unless switched on", () => {
    expect(statsOn(undefined)).toBe(false);
    expect(statsOn("junk")).toBe(false);
    expect(statsOn(true)).toBe(false);
    expect(statsOn("on")).toBe(true);
  });
});
