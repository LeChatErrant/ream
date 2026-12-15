import { describe, it, expect } from "vitest";
import {
  encode,
  decode,
  filePaths,
  buildBackup,
  checkManifest,
  matchBook,
  remapIds,
  planRestore,
  reconcileSeries,
  backupFileName,
  backupStatus,
  uncoveredBooks,
  doneChapters,
  previewRestore,
  chooseFrom,
  REMIND_AFTER_DAYS,
  agoLabel,
  safeName,
  snapshotsToKeep,
  withoutFiles,
  MANIFEST,
  KIND,
} from "../src/lib/backup.js";

const blob = (s, type = "") => new Blob([s], { type });
const book = (id, extra = {}) => ({
  id,
  title: `Book ${id}`,
  author: "Ann Author",
  fileName: `book-${id}.epub`,
  fileBlob: blob(`epub-${id}`, "application/epub+zip"),
  coverBlob: blob(`cover-${id}`, "image/png"),
  chapters: [{ label: "One", href: "c1.xhtml" }],
  seriesId: null,
  addedAt: 1,
  ...extra,
});

// Lay the files of a built backup out as decode() expects them.
async function roundTrip(built) {
  const byName = new Map(built.files.map((f) => [f.name, f.data]));
  const manifest = JSON.parse(await byName.get(MANIFEST).text());
  const files = new Map();
  for (const [path, { how }] of filePaths(manifest.db)) {
    const b = byName.get(path);
    files.set(path, how === "blob" ? b : await b.arrayBuffer());
  }
  return { manifest, db: decode(manifest.db, files) };
}

describe("encode / decode", () => {
  it("keeps every kind of value a store holds", async () => {
    const files = [];
    const value = {
      s: "x",
      n: 3,
      inf: Infinity,
      nul: null,
      arr: [1, undefined, "b"],
      date: new Date("2026-01-02T03:04:05Z"),
      map: new Map([["a", 1]]),
      set: new Set([2]),
      big: 10n,
      bytes: new Uint8Array([1, 2, 3]),
      buf: new Uint8Array([9, 8]).buffer,
      file: blob("hello", "text/plain"),
      fn: () => 1,
      handle: new (class FileSystemFileHandle {})(),
    };
    const enc = encode(value, (b) => (files.push(b), `f${files.length}`));
    expect(JSON.parse(JSON.stringify(enc))).toEqual(enc);
    expect(enc).not.toHaveProperty("fn");
    expect(enc).not.toHaveProperty("handle");
    const store = new Map();
    for (const [path, { how }] of filePaths(enc)) {
      const b = files[Number(path.slice(1)) - 1];
      store.set(path, how === "blob" ? b : await b.arrayBuffer());
    }
    const dec = decode(enc, store);
    expect(dec.s).toBe("x");
    expect(dec.inf).toBe(Infinity);
    expect(dec.arr).toEqual([1, null, "b"]);
    expect(dec.date.toISOString()).toBe("2026-01-02T03:04:05.000Z");
    expect(dec.map.get("a")).toBe(1);
    expect(dec.set.has(2)).toBe(true);
    expect(dec.big).toBe(10n);
    expect([...dec.bytes]).toEqual([1, 2, 3]);
    expect(dec.bytes).toBeInstanceOf(Uint8Array);
    expect([...new Uint8Array(dec.buf)]).toEqual([9, 8]);
    expect(await dec.file.text()).toBe("hello");
  });
});

describe("buildBackup", () => {
  const db = {
    books: [
      book("a", { title: "Le Château / Tome 1" }),
      book("b", { format: "pdf", fileBlob: blob("pdf", "application/pdf"), coverBlob: null }),
    ],
    series: [{ id: "s", name: "S", bookIds: ["a"] }],
    progress: [{ bookId: "a", cfi: "x", updatedAt: 5 }],
    stats: [
      { id: "2026-11-30|a", ms: 100 },
      { id: "2026-12-01|a", ms: 50 },
    ],
    kv: [
      ["ui", { sort: "recent" }],
      ["proof-export-handle", { kind: "file" }],
      ["proof-decisions", { decisions: {} }],
    ],
  };
  const local = [
    ["ream-proofread", "1"],
    ["pendingpos:a", "{}"],
  ];

  it("a full backup holds the books as readable files, and every record", async () => {
    const built = buildBackup({
      db,
      local,
      kind: KIND.full,
      version: "1.2.3",
      now: new Date("2026-12-01T10:00:00Z"),
    });
    expect(built.files.map((f) => f.name)).toEqual([
      MANIFEST,
      "books/Le Château Tome 1 - Ann Author.epub",
      "covers/Le Château Tome 1 - Ann Author.png",
      "books/Book b - Ann Author.pdf",
    ]);
    const { manifest, db: back } = await roundTrip(built);
    expect(manifest).toMatchObject({
      app: "Ream",
      format: 1,
      kind: "full",
      version: "1.2.3",
      summary: { books: 2, series: 1, progress: 1, days: 2 },
    });
    expect(manifest.local).toEqual([["ream-proofread", "1"]]);
    expect(back.kv.map(([k]) => k)).toEqual(["ui", "proof-decisions"]);
    expect(await back.books[0].fileBlob.text()).toBe("epub-a");
    expect(await back.books[0].coverBlob.text()).toBe("cover-a");
    expect(back.books[1].coverBlob).toBeNull();
    expect(back.progress).toEqual(db.progress);
    expect(back.series).toEqual(db.series);
  });

  it("a reading-data backup leaves the files out but says what they were", async () => {
    const built = buildBackup({ db, local, kind: KIND.data });
    expect(built.files.map((f) => f.name)).toEqual([MANIFEST]);
    const { db: back } = await roundTrip(built);
    expect(back.books[0].fileBlob).toEqual({ $ream: "omitted", size: 6, type: "application/epub+zip" });
    expect(back.books[0].chapters).toEqual(db.books[0].chapters);
  });

  it("names clashing files apart", () => {
    const twins = { books: [book("a", { title: "Same" }), book("b", { title: "Same" })], kv: [] };
    const names = buildBackup({ db: twins }).files.map((f) => f.name);
    expect(names).toContain("books/Same - Ann Author.epub");
    expect(names).toContain("books/Same - Ann Author (2).epub");
  });

  it("is checked before restoring", () => {
    expect(() => checkManifest({ app: "Other" })).toThrow(/isn’t a Ream backup/);
    expect(() => checkManifest({ app: "Ream", format: 99, db: {} })).toThrow(/newer Ream/);
    expect(checkManifest({ app: "Ream", format: 1, db: {} }).format).toBe(1);
  });
});

describe("matchBook", () => {
  const here = [
    book("x", { fileName: "dune.epub", title: "Dune", author: "Frank Herbert" }),
    book("y", { title: "Other" }),
  ];
  const omitted = (size) => ({ $ream: "omitted", size, type: "" });
  it("by id, then by file, then by the only title + author", () => {
    expect(matchBook({ id: "y", fileBlob: omitted(1) }, here).id).toBe("y");
    expect(matchBook({ id: "old", fileName: "dune.epub", fileBlob: omitted(6) }, here).id).toBe("x");
    expect(
      matchBook({ id: "old", title: "  DUNE ", author: "frank herbert", fileBlob: omitted(1) }, here).id
    ).toBe("x");
    expect(matchBook({ id: "old", title: "Dune", author: "Someone else" }, here)).toBeNull();
    expect(matchBook({ id: "x" }, here, new Set(["x"]))).toBeNull();
  });
  it("never guesses between two candidates", () => {
    const twins = [book("p", { title: "T" }), book("q", { title: "T" })];
    expect(matchBook({ id: "z", title: "T", author: "Ann Author" }, twins)).toBeNull();
  });
});

describe("remapIds", () => {
  it("swaps ids in values, keys and stats rows, nothing else", () => {
    const ids = new Map([["old", "new"]]);
    expect(
      remapIds(
        { bookId: "old", map: { old: 1 }, list: ["old", "older"], id: "2026-12-01|old", other: "gold" },
        ids
      )
    ).toEqual({
      bookId: "new",
      map: { new: 1 },
      list: ["new", "older"],
      id: "2026-12-01|new",
      other: "gold",
    });
  });
});

describe("planRestore", () => {
  it("restores books with their files, and gives file-less ones the file here", () => {
    const here = [book("a"), book("x2", { title: "Moved", fileName: "moved.epub" })];
    const backup = {
      books: [
        book("full"),
        {
          ...book("a"),
          title: "Renamed",
          fileBlob: { $ream: "omitted", size: 6 },
          coverBlob: { $ream: "omitted", size: 7 },
        },
        {
          ...book("x1", { title: "Moved", fileName: "moved.epub" }),
          fileBlob: { $ream: "omitted", size: 7 },
        },
        { ...book("gone"), fileBlob: { $ream: "omitted", size: 9 } },
      ],
      series: [{ id: "s", bookIds: ["x1", "gone"] }],
      progress: [{ bookId: "x1", cfi: "c" }, { bookId: "gone" }, { bookId: "a" }],
      stats: [
        { id: "d|x1", bookId: "x1" },
        { id: "d|gone", bookId: "gone" },
      ],
      kv: [
        ["ui", { lastReadBookId: "x1" }],
        ["proof-export-handle", {}],
      ],
    };
    const plan = planRestore(backup, here);
    expect(plan.books.map((b) => b.id)).toEqual(["full", "a", "x2"]);
    expect(plan.books[1].title).toBe("Renamed");
    expect(plan.books[1].fileBlob).toBe(here[0].fileBlob);
    expect(plan.books[1].coverBlob).toBe(here[0].coverBlob);
    expect(plan.books[2].fileBlob).toBe(here[1].fileBlob);
    expect(plan.skipped).toEqual(["Book gone"]);
    expect(plan.matched).toBe(2);
    expect(plan.progress.map((p) => p.bookId)).toEqual(["x2", "a"]);
    expect(plan.stats.map((s) => s.id)).toEqual(["d|x2", "d|gone"]);
    expect(plan.series[0].bookIds).toEqual(["x2", "gone"]);
    expect(plan.kv).toEqual([["ui", { lastReadBookId: "x2" }]]);
  });

  it("restores a snapshot (books without files) by id", () => {
    const here = [book("a")];
    const meta = { ...book("a", { title: "Before" }), fileBlob: undefined, coverBlob: undefined };
    const plan = planRestore({ books: [meta], progress: [{ bookId: "a" }] }, here);
    expect(plan.books[0]).toMatchObject({ id: "a", title: "Before" });
    expect(plan.books[0].fileBlob).toBe(here[0].fileBlob);
    expect(plan.skipped).toEqual([]);
  });
});

describe("reconcileSeries", () => {
  it("series list the books naming them; empty series go; dangling links are cut", () => {
    const books = [
      { id: "a", seriesId: "s" },
      { id: "b", seriesId: "s" },
      { id: "c", seriesId: "missing" },
      { id: "d", seriesId: null },
    ];
    const series = [
      { id: "s", bookIds: ["b", "zz"] },
      { id: "e", bookIds: ["d"] },
      { id: "ok", bookIds: [] },
    ];
    const r = reconcileSeries([...books, { id: "f", seriesId: "ok" }], series);
    expect(r.books).toEqual([{ id: "c", seriesId: null }]);
    expect(r.series).toEqual([
      { id: "s", bookIds: ["b", "a"] },
      { id: "ok", bookIds: ["f"] },
    ]);
    expect(r.removeSeries).toEqual(["e"]);
  });
});

describe("labels", () => {
  it("file names, reminders, ages", () => {
    const now = new Date(2026, 11, 1, 10);
    expect(backupFileName(KIND.full, now)).toBe("Ream backup 2026-12-01.zip");
    expect(backupFileName(KIND.data, now)).toBe("Ream reading data 2026-12-01.zip");
    const day = 86400000;
    const t = now.getTime();
    expect(agoLabel(t, t)).toBe("today");
    expect(agoLabel(t - day, t)).toBe("yesterday");
    expect(agoLabel(t - 3 * day, t)).toBe("3 days ago");
    expect(agoLabel(t - 20 * day, t)).toBe("2 weeks ago");
    expect(agoLabel(t - 95 * day, t)).toBe("3 months ago");
    expect(safeName('  a/b:c*?"<>|  ')).toBe("a b c");
    expect(safeName("...")).toBe("Untitled");
  });
});

describe("snapshots", () => {
  const day = 86400000;
  it("keeps the latest few and one from before a day, a week, a month", () => {
    const now = 100 * day;
    const at = [0.1, 0.2, 0.3, 0.4, 0.5, 2, 3, 8, 9, 40, 50].map((d) => ({ id: `d${d}`, at: now - d * day }));
    expect(snapshotsToKeep(at, now)).toEqual(["d0.1", "d0.2", "d0.3", "d2", "d8", "d40"]);
    expect(snapshotsToKeep(at.slice(0, 2), now)).toEqual(["d0.1", "d0.2"]);
  });
  it("hold no files", () => {
    expect(withoutFiles({ a: [blob("x"), 1], b: new ArrayBuffer(2), c: { d: "e" } })).toEqual({
      a: [null, 1],
      b: null,
      c: { d: "e" },
    });
  });
});

describe("backupStatus", () => {
  const day = 86400000;
  const now = Date.UTC(2026, 11, 8);
  const read = (bookId, n, updatedAt = now - 30 * day) => ({
    bookId,
    updatedAt,
    chapters: Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, { done: true }])),
  });
  const lib = [book("a", { addedAt: now - 60 * day }), book("b", { addedAt: now - 60 * day })];

  it("counts chapters read", () => {
    expect(doneChapters([read("a", 3), { bookId: "b", chapters: { x: { done: false } } }, {}])).toBe(3);
  });

  it("nothing to back up without books; never backed up is due two weeks after the first book", () => {
    expect(backupStatus({ books: [], now }).due).toBe(false);
    expect(backupStatus({ books: lib, now })).toMatchObject({ due: true, reason: "never" });
    const fresh = [book("a", { addedAt: now - day })];
    expect(backupStatus({ books: fresh, now }).due).toBe(false);
    expect(backupStatus({ books: fresh, now: now + REMIND_AFTER_DAYS * day }).reason).toBe("never");
  });

  it("books in no full backup are told — by the ids kept, else by when added — but not due before two weeks", () => {
    const full = { at: now - day, ids: ["a"], done: 0 };
    const st = backupStatus({ last: { full }, books: lib, now });
    expect(st).toMatchObject({ due: false, reason: null });
    expect(st.uncovered.map((b) => b.id)).toEqual(["b"]);
    expect(backupStatus({ last: { full: { ...full, at: now - 20 * day } }, books: lib, now }).reason).toBe(
      "time"
    );
    const old = { at: now - day }; // a record from before ids were kept
    const late = book("c", { addedAt: now - 1000 });
    expect(uncoveredBooks([...lib, late], old).map((b) => b.id)).toEqual(["c"]);
    // A reading-only backup holds no files: every book is still in none.
    expect(
      backupStatus({ last: { data: { at: now - day, done: 0 } }, books: lib, now }).uncovered
    ).toHaveLength(2);
  });

  it("due only two weeks on, and only with something new since", () => {
    const full = (at, done) => ({ full: { at, ids: ["a", "b"], done } });
    // A lot read, but a day ago: not due.
    expect(
      backupStatus({ last: full(now - day, 0), books: lib, progress: [read("a", 50)], now })
    ).toMatchObject({
      due: false,
      chapters: 50,
    });
    // Two weeks, nothing read since: not due.
    expect(
      backupStatus({ last: full(now - 20 * day, 3), books: lib, progress: [read("a", 3)], now }).due
    ).toBe(false);
    // Two weeks and a chapter since: due.
    expect(
      backupStatus({ last: full(now - 20 * day, 2), books: lib, progress: [read("a", 3)], now }).reason
    ).toBe("time");
    // Old record (no chapter count): reading since goes by progress updated after it.
    const old = { full: { at: now - 20 * day, ids: ["a", "b"] } };
    expect(backupStatus({ last: old, books: lib, progress: [read("a", 3, now - day)], now }).reason).toBe(
      "time"
    );
    expect(backupStatus({ last: old, books: lib, progress: [read("a", 3, now - 30 * day)], now }).due).toBe(
      false
    );
  });
});

describe("choosing what a restore brings back", () => {
  const manifest = {
    kind: KIND.full,
    db: {
      books: [
        { id: "a", title: "A", fileBlob: { $ream: "blob", path: "books/A.epub", size: 5 } },
        { id: "b", title: "B", fileName: "b.epub", fileBlob: { $ream: "omitted", size: 6 } },
        { id: "c", title: "C", fileBlob: { $ream: "omitted", size: 7 } },
      ],
      series: [{ id: "s", bookIds: ["a", "b"] }],
      progress: [{ bookId: "a" }, { bookId: "b" }, { bookId: "c" }],
      stats: [{ id: "d1|a" }, { id: "d1|b" }, { id: "d2|a" }],
      kv: [
        ["ui", { theme: "sepia" }],
        ["proof-decisions", {}],
      ],
    },
    local: [
      ["ream-proofread", "1"],
      ["ream-other", "x"],
    ],
  };

  it("previews each book: in the file, standing in from here, or unavailable", () => {
    const here = [{ id: "b2", title: "B", fileName: "b.epub", fileBlob: new Blob(["123456"]) }];
    const p = previewRestore(manifest, here);
    expect(p.books.map((b) => [b.id, b.file, b.ok])).toEqual([
      ["a", true, true],
      ["b", false, true],
      ["c", false, false],
    ]);
    expect(p).toMatchObject({ progress: 3, days: 2, settings: true, proof: true });
    expect(previewRestore({ db: { books: [] } }, [])).toMatchObject({ settings: true, proof: false });
  });

  it("leaves out unchosen books — with their progress and stats — and unchosen parts", () => {
    const c = chooseFrom(manifest.db, manifest.local, { only: new Set(["a"]), settings: false });
    expect(c.db.books.map((b) => b.id)).toEqual(["a"]);
    expect(c.db.progress).toEqual([{ bookId: "a" }]);
    expect(c.db.stats.map((r) => r.id)).toEqual(["d1|a", "d2|a"]);
    expect(c.db.kv.map(([k]) => k)).toEqual(["proof-decisions"]);
    expect(c.local.map(([k]) => k)).toEqual(["ream-proofread"]);
    expect(c.scope.kv("ui")).toBe(false);
    expect(c.scope.kv("proof-package")).toBe(true);
    expect(c.writeBooks).toBe(true);
  });

  it("books off: the files aren't read and the books aren't written, but progress still maps", () => {
    const c = chooseFrom(manifest.db, manifest.local, { books: false, stats: false });
    expect(filePaths(c.db).size).toBe(0);
    expect(c.db.books[0].fileBlob).toEqual({ $ream: "omitted", size: 5, type: "" });
    expect(c.db.series).toEqual([]);
    expect(c.db.stats).toEqual([]);
    const here = [{ ...book("a"), title: "A" }];
    const plan = planRestore(decode(c.db, new Map()), here, { writeBooks: c.writeBooks });
    expect(plan.books).toEqual([]);
    expect(plan.progress.map((p) => p.bookId)).toEqual(["a"]);
  });
});
