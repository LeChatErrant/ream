import { describe, it, expect } from "vitest";
import { storageBreakdown, largestBooks, partShares, approxBytes } from "../src/lib/storage.js";

const MB = 1024 * 1024;
const blob = (n, type = "") => new Blob([new Uint8Array(n)], { type });
const epub = (id, kb, cover = 0) => ({
  id,
  title: `Book ${id}`,
  author: "A",
  chapters: [{ label: "One", href: "c1.html" }],
  fileBlob: blob(kb * 1024, "application/epub+zip"),
  coverBlob: cover ? blob(cover * 1024) : null,
});
const pdf = (id, kb) => ({
  id,
  title: `Doc ${id}`,
  format: "pdf",
  fileBlob: blob(kb * 1024, "application/pdf"),
});
const group = (r, key) => r.groups.find((g) => g.key === key);
const part = (r, key) => r.groups.flatMap((g) => g.items).find((i) => i.key === key);

describe("approxBytes", () => {
  it("sizes files exactly and records by their contents", () => {
    expect(approxBytes(blob(500))).toBe(500);
    expect(approxBytes(new Uint8Array(64))).toBe(64);
    expect(approxBytes("abc")).toBe(3);
    expect(approxBytes("é")).toBe(1); // Latin-1: one byte
    expect(approxBytes("日本")).toBe(4); // beyond Latin-1: two each
    expect(approxBytes(42)).toBe(8);
    expect(approxBytes({ ab: "xyz", n: 1 })).toBe(2 + 3 + 1 + 8);
    expect(approxBytes([1, 2])).toBe(16);
    expect(approxBytes(new Map([["k", "v"]]))).toBe(2);
  });
  it("counts a shared object once and survives cycles", () => {
    const o = { s: "abcd" };
    o.self = o;
    expect(approxBytes(o)).toBe(1 + 4 + 4);
  });
});

describe("storageBreakdown", () => {
  const data = {
    books: [epub("a", 200, 30), epub("b", 300), pdf("c", 1000)],
    series: [{ id: "s", name: "Saga", bookIds: ["a", "b"] }],
    progress: [{ bookId: "a", cfi: "epubcfi(/6/2)", chapters: {} }],
    stats: [
      { id: "2026-11-01|a", ms: 60000 },
      { id: "2026-11-01|b", ms: 1000 },
      { id: "2026-11-02|a", ms: 5000 },
    ],
    kv: [
      ["ui", { sort: "recent" }],
      ["proof-package", { format: "ream-proofreading", findings: [{ id: 1 }, { id: 2 }] }],
      ["proof-decisions", { decisions: { 1: { status: "accepted" } } }],
    ],
    local: [
      ["ream-proofread", "1"],
      ["ream.settingsTab", "general"],
    ],
    offline: { bytes: 2 * MB, files: 30 },
  };

  it("sizes every part and says what it holds", () => {
    const r = storageBreakdown({ usage: 10 * MB, quota: 1000 * MB }, data);
    expect(part(r, "epub")).toMatchObject({ bytes: 500 * 1024, hint: "2 EPUBs" });
    expect(part(r, "pdf")).toMatchObject({ bytes: 1000 * 1024, hint: "1 PDF" });
    expect(part(r, "covers")).toMatchObject({ bytes: 30 * 1024, hint: "1 cover" });
    expect(part(r, "details").bytes).toBeGreaterThan(0);
    expect(part(r, "details").bytes).toBeLessThan(1024); // the files aren't in it
    expect(part(r, "progress").hint).toBe("1 book");
    expect(part(r, "stats").hint).toBe("2 days of reading");
    expect(part(r, "proof").hint).toBe("2 suggestions · 1 decision");
    expect(part(r, "proof").bytes).toBe(
      "proof-package".length +
        approxBytes(data.kv[1][1]) +
        "proof-decisions".length +
        approxBytes(data.kv[2][1]) +
        ("ream-proofread".length + 1) * 2
    );
    expect(part(r, "settings").bytes).toBe(
      2 + approxBytes({ sort: "recent" }) + ("ream.settingsTab".length + "general".length) * 2
    );
    expect(part(r, "offline")).toMatchObject({
      bytes: 2 * MB,
      hint: "Code, fonts and the PDF engine · 30 files",
    });
  });

  it("groups add up, and what the browser reports beyond them is its overhead", () => {
    const r = storageBreakdown({ usage: 10 * MB, quota: 1000 * MB }, data);
    for (const g of r.groups.filter((g) => g.items.length))
      expect(g.bytes).toBe(g.items.reduce((n, i) => n + i.bytes, 0));
    expect(group(r, "browser").bytes).toBe(10 * MB - r.counted);
    expect(r.used).toBe(10 * MB);
    expect(r.free).toBe(990 * MB);
    expect(r.groups.map((g) => g.key)).toEqual(["library", "reading", "app", "browser"]);
  });

  it("never shows a total smaller than what it counted", () => {
    const r = storageBreakdown({ usage: 1024, quota: 50 * MB }, data);
    expect(group(r, "browser").bytes).toBe(0);
    expect(r.used).toBe(r.counted);
  });

  it("without an estimate or caches (an older browser), an empty library", () => {
    const r = storageBreakdown(null, {});
    expect(r.quota).toBeNull();
    expect(r.free).toBeNull();
    expect(r.used).toBe(0);
    expect(group(r, "browser").hint).toBe("Not reported by this browser");
    expect(part(r, "epub").hint).toBe("None");
    expect(part(r, "stats").hint).toBe("None yet");
    expect(part(r, "proof").hint).toBe("None");
    expect(part(r, "offline").hint).toBe("Not installed for offline use");
  });
});

describe("largestBooks", () => {
  it("biggest first, at most `top`, files only", () => {
    const books = [epub("a", 1), pdf("b", 9), epub("c", 5), epub("d", 3), { id: "e", title: "Empty" }];
    const r = largestBooks(books, 3);
    expect(r.map((b) => [b.id, b.pdf])).toEqual([
      ["b", true],
      ["c", false],
      ["d", false],
    ]);
    expect(r[0].bytes).toBe(9 * 1024);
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

describe("safety copies", () => {
  it("count with your reading", () => {
    const snap = (id) => ({ id, data: { progress: [{ bookId: "a", cfi: "x".repeat(1000) }] } });
    const r = storageBreakdown(null, { snapshots: [snap(1), snap(2)] });
    const part = r.groups.find((g) => g.key === "reading").items.find((i) => i.key === "snapshots");
    expect(part.hint).toMatch(/^2 copies/);
    expect(part.bytes).toBeGreaterThan(2000);
    const none = storageBreakdown(null, {})
      .groups.find((g) => g.key === "reading")
      .items.find((i) => i.key === "snapshots");
    expect(none).toMatchObject({ hint: "None yet", bytes: approxBytes([]) });
  });
});
