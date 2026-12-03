import { describe, it, expect } from "vitest";
import { statsOn, statsVersion, devOn } from "../src/lib/features.js";

describe("beta features: reading stats", () => {
  it("is off unless switched on", () => {
    expect(statsOn(undefined)).toBe(false);
    expect(statsOn("junk")).toBe(false);
    expect(statsOn(true)).toBe(false);
    expect(statsOn("on")).toBe(true);
    expect(statsOn("v2")).toBe(true);
  });
  it("shows the first version unless the second is picked", () => {
    expect(statsVersion("on")).toBe(1);
    expect(statsVersion(undefined)).toBe(1);
    expect(statsVersion("v2")).toBe(2);
  });
});

describe("developer mode", () => {
  it("is off unless switched on", () => {
    expect(devOn(undefined)).toBe(false);
    expect(devOn(true)).toBe(false);
    expect(devOn("on")).toBe(true);
  });
});
