import { describe, it, expect } from "vitest";
import { storageBreakdown, partShares, STORAGE_PARTS } from "../src/lib/storage.js";

const MB = 1024 * 1024;
const blob = (n, type = "") => ({ size: n, type });
const epub = (id, mb, cover = 0) => ({
  id,
  title: `Book ${id}`,
  author: "A",
  fileBlob: blob(mb * MB, "application/epub+zip"),
  coverBlob: cover ? blob(cover * MB) : null,
});
const pdf = (id, mb) => ({
  id,
  title: `Doc ${id}`,
  format: "pdf",
  fileBlob: blob(mb * MB, "application/pdf"),
});
const part = (r, key) => r.parts.find((p) => p.key === key).bytes;

describe("storageBreakdown", () => {
  it("counts books, PDFs and covers from the books, the rest from the estimate", () => {
    const r = storageBreakdown({ usage: 20 * MB, quota: 1000 * MB }, [
      epub("a", 2, 0.5),
      epub("b", 3),
      pdf("c", 10),
    ]);
    expect(part(r, "books")).toBe(5 * MB);
    expect(part(r, "pdfs")).toBe(10 * MB);
    expect(part(r, "covers")).toBe(0.5 * MB);
    expect(part(r, "other")).toBe(4.5 * MB);
    expect(r.used).toBe(20 * MB);
    expect(r.quota).toBe(1000 * MB);
    expect(r.free).toBe(980 * MB);
    expect(r.counts).toEqual({ books: 2, pdfs: 1 });
    expect(r.parts.map((p) => p.key)).toEqual(STORAGE_PARTS.map((p) => p.key));
  });

  it("never shows a total smaller than the books it holds", () => {
    // A padded / stale estimate below what the books alone take.
    const r = storageBreakdown({ usage: 1 * MB, quota: 50 * MB }, [epub("a", 4)]);
    expect(part(r, "other")).toBe(0);
    expect(r.used).toBe(4 * MB);
    expect(r.free).toBe(46 * MB);
  });

  it("works without an estimate (an older browser)", () => {
    const r = storageBreakdown(null, [epub("a", 1)]);
    expect(r.used).toBe(1 * MB);
    expect(r.quota).toBeNull();
    expect(r.free).toBeNull();
    expect(part(r, "other")).toBe(0);
  });

  it("lists the largest books first, at most `top`", () => {
    const books = [epub("a", 1), pdf("b", 9), epub("c", 5), epub("d", 3), { id: "e", title: "Empty" }];
    const r = storageBreakdown({ usage: 0 }, books, 3);
    expect(r.largest.map((b) => [b.id, b.pdf])).toEqual([
      ["b", true],
      ["c", false],
      ["d", false],
    ]);
    expect(r.largest[0].bytes).toBe(9 * MB);
  });

  it("an empty library", () => {
    const r = storageBreakdown({ usage: 3 * MB, quota: 10 * MB }, []);
    expect(r.largest).toEqual([]);
    expect(part(r, "other")).toBe(3 * MB);
    expect(r.counts).toEqual({ books: 0, pdfs: 0 });
  });
});

describe("partShares", () => {
  it("whole percentages, a small part still shows", () => {
    const parts = [{ bytes: 990 }, { bytes: 0 }, { bytes: 1 }, { bytes: 9 }];
    expect(partShares(parts, 1000)).toEqual([99, 0, 1, 1]);
  });
  it("nothing used: nothing shown", () => {
    expect(partShares([{ bytes: 0 }], 0)).toEqual([0]);
  });
});
