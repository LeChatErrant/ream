import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { zip, unzip, crc32, crc32Blob, ZipError } from "../src/lib/zip.js";

const text = (b) => b.text();
const bytes = (n, seed = 1) => {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = (i * 31 + seed) & 0xff;
  return a;
};

describe("crc32", () => {
  it("matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
  it("is the same read in chunks as in one go", async () => {
    const data = bytes(9 * 1024 * 1024 + 17);
    expect(await crc32Blob(new Blob([data]))).toBe(crc32(data));
  });
});

describe("zip / unzip", () => {
  it("round-trips files, names in any script included", async () => {
    const book = bytes(70_000, 7);
    const archive = await zip([
      { name: "ream-backup.json", data: '{"a":1}' },
      { name: "books/Le Château — tome 1.epub", data: new Blob([book], { type: "application/epub+zip" }) },
      { name: "covers/影.jpg", data: bytes(10) },
      { name: "empty.txt", data: "" },
    ]);
    expect(archive.type).toBe("application/zip");
    const files = await unzip(archive);
    expect([...files.keys()]).toEqual([
      "ream-backup.json",
      "books/Le Château — tome 1.epub",
      "covers/影.jpg",
      "empty.txt",
    ]);
    expect(await text(await files.get("ream-backup.json").blob({ verify: true }))).toBe('{"a":1}');
    const b = await files
      .get("books/Le Château — tome 1.epub")
      .blob({ verify: true, type: "application/epub+zip" });
    expect(b.type).toBe("application/epub+zip");
    expect(new Uint8Array(await b.arrayBuffer())).toEqual(book);
    expect((await files.get("empty.txt").blob()).size).toBe(0);
  });

  it("reports progress over the bytes it checksums", async () => {
    const seen = [];
    await zip(
      [
        { name: "a", data: bytes(5000) },
        { name: "b", data: bytes(3000) },
      ],
      { onProgress: (d, t) => seen.push([d, t]) }
    );
    expect(seen[0]).toEqual([0, 8000]);
    expect(seen.at(-1)).toEqual([8000, 8000]);
  });

  it("writes archives other tools read", async () => {
    const archive = await zip([
      { name: "ream-backup.json", data: '{"ok":true}' },
      { name: "books/Été.epub", data: bytes(1234) },
    ]);
    const z = await JSZip.loadAsync(await archive.arrayBuffer());
    expect(await z.file("ream-backup.json").async("string")).toBe('{"ok":true}');
    expect(await z.file("books/Été.epub").async("uint8array")).toEqual(bytes(1234));
  });

  it("reads archives re-zipped by other tools (compressed, with folders)", async () => {
    const z = new JSZip();
    z.file("ream-backup.json", '{"again":true}'.repeat(50));
    z.folder("books").file("x.epub", bytes(4000));
    const blob = new Blob([await z.generateAsync({ type: "uint8array", compression: "DEFLATE" })]);
    const files = await unzip(blob);
    expect(files.has("books/")).toBe(false);
    expect(await text(await files.get("ream-backup.json").blob({ verify: true }))).toBe(
      '{"again":true}'.repeat(50)
    );
    expect(
      new Uint8Array(await (await files.get("books/x.epub").blob({ verify: true })).arrayBuffer())
    ).toEqual(bytes(4000));
  });

  it("refuses what isn't a ZIP, and notices damage", async () => {
    await expect(unzip(new Blob(["just some text"]))).rejects.toThrow(ZipError);
    const archive = new Uint8Array(await (await zip([{ name: "a.bin", data: bytes(1000) }])).arrayBuffer());
    archive[30 + 5 + 10] ^= 0xff; // a byte inside the file's data
    const files = await unzip(new Blob([archive]));
    await expect(files.get("a.bin").blob({ verify: true })).rejects.toThrow(/damaged/);
    // Cut short: the directory at the end is gone.
    await expect(unzip(new Blob([archive.slice(0, 500)]))).rejects.toThrow(ZipError);
  });
});
