import { describe, it, expect } from "vitest";
import { structuralParent, routeChain } from "../src/lib/route-chain.js";

const books = {
  solo: { id: "solo" },
  v1: { id: "v1", seriesId: "s1" },
  orphan: { id: "orphan", seriesId: "gone" },
};
const series = { s1: { id: "s1" } };
const lookups = { bookById: (id) => books[id], seriesById: (id) => series[id] };
const depth = (s) => routeChain(s, lookups).length - 1;

describe("structuralParent", () => {
  it("the library is the root", () => {
    expect(structuralParent({ route: "library" }, lookups)).toBeNull();
    expect(structuralParent(null, lookups)).toBeNull();
  });
  it("a book's reader and chapters go to its page — a volume's to its series", () => {
    expect(structuralParent({ route: "reader", id: "solo" }, lookups)).toEqual({
      route: "info",
      kind: "book",
      id: "solo",
    });
    expect(structuralParent({ route: "reader", id: "v1" }, lookups)).toEqual({
      route: "info",
      kind: "series",
      id: "s1",
    });
    expect(structuralParent({ route: "chapters", kind: "book", id: "v1" }, lookups)).toEqual({
      route: "info",
      kind: "series",
      id: "s1",
    });
    expect(structuralParent({ route: "chapters", kind: "series", id: "s1" }, lookups)).toEqual({
      route: "info",
      kind: "series",
      id: "s1",
    });
    // A series that no longer exists: the book's own page.
    expect(structuralParent({ route: "reader", id: "orphan" }, lookups)).toEqual({
      route: "info",
      kind: "book",
      id: "orphan",
    });
  });
  it("info and settings go to the library", () => {
    expect(structuralParent({ route: "info", kind: "book", id: "solo" }, lookups)).toEqual({
      route: "library",
    });
    expect(structuralParent({ route: "settings" }, lookups)).toEqual({ route: "library" });
  });
  it("stats: narrowed pages go back up their trail, then to the page they belong to", () => {
    expect(structuralParent({ route: "stats", kind: "all" }, lookups)).toEqual({ route: "library" });
    expect(structuralParent({ route: "stats", kind: "book", id: "solo" }, lookups)).toEqual({
      route: "info",
      kind: "book",
      id: "solo",
    });
    const narrowed = {
      route: "stats",
      kind: "book",
      id: "v1",
      from: [{ kind: "all" }, { kind: "series", id: "s1" }],
    };
    expect(structuralParent(narrowed, lookups)).toEqual({
      route: "stats",
      kind: "series",
      id: "s1",
      from: [{ kind: "all" }],
      restore: true,
    });
  });
});

describe("routeChain", () => {
  it("walks from the library to the screen", () => {
    expect(routeChain({ route: "reader", id: "v1" }, lookups)).toEqual([
      { route: "library" },
      { route: "info", kind: "series", id: "s1" },
      { route: "reader", id: "v1" },
    ]);
  });
  it("gives each screen its depth: the history entries kept under it", () => {
    expect(depth({ route: "library" })).toBe(0);
    expect(depth({ route: "settings" })).toBe(1);
    expect(depth({ route: "info", kind: "series", id: "s1" })).toBe(1);
    expect(depth({ route: "reader", id: "solo" })).toBe(2);
    expect(depth({ route: "chapters", kind: "series", id: "s1" })).toBe(2);
    expect(depth({ route: "stats", kind: "all" })).toBe(1);
    // everything › series › volume: three stats pages above the library.
    expect(
      depth({ route: "stats", kind: "book", id: "v1", from: [{ kind: "all" }, { kind: "series", id: "s1" }] })
    ).toBe(3);
    expect(depth({ route: "stats", kind: "book", id: "v1", from: "all" })).toBe(2);
  });
});
