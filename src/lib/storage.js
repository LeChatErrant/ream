// =========================================================================
// Storage — what the library takes up on the device, for the Settings
// screen's General tab (src/settings.js). Pure: the browser's own estimate
// (navigator.storage.estimate(): `usage` and `quota`, either may be missing)
// and the books in memory go in; the figures the screen shows come out.
//
// The estimate is the whole origin — books, covers, progress, stats and the
// app's own offline files (the service worker's cache) — and browsers round
// or pad it, so the parts we can count exactly (every book's file and cover)
// are taken from the books themselves and "Everything else" is what is left.
// The total is never shown smaller than the parts it is made of.
// =========================================================================

// The parts of the bar, in order.
export const STORAGE_PARTS = [
  { key: "books", label: "Books" },
  { key: "pdfs", label: "PDFs" },
  { key: "covers", label: "Covers" },
  { key: "other", label: "App & everything else" },
];

const isPdf = (b) => b.format === "pdf" || b.fileBlob?.type === "application/pdf";
const size = (blob) => (blob && Number.isFinite(blob.size) ? blob.size : 0);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);

/**
 * The library's footprint.
 * @param {{usage?: number, quota?: number} | null} estimate the browser's estimate, if any
 * @param {Array} books the books in memory ({ id, title, author, format, fileBlob, coverBlob })
 * @param {number} [top] how many of the largest books to list
 * @returns {{ used: number, quota: number | null, free: number | null,
 *   parts: Array<{key: string, label: string, bytes: number}>,
 *   largest: Array<{id: string, title: string, author: string, pdf: boolean, bytes: number}>,
 *   counts: {books: number, pdfs: number} }}
 */
export function storageBreakdown(estimate, books, top = 5) {
  const bytes = { books: 0, pdfs: 0, covers: 0, other: 0 };
  const counts = { books: 0, pdfs: 0 };
  for (const b of books || []) {
    const pdf = isPdf(b);
    bytes[pdf ? "pdfs" : "books"] += size(b.fileBlob);
    counts[pdf ? "pdfs" : "books"]++;
    bytes.covers += size(b.coverBlob);
  }
  const counted = bytes.books + bytes.pdfs + bytes.covers;
  const usage = num(estimate?.usage);
  bytes.other = usage == null ? 0 : Math.max(0, usage - counted);
  const used = counted + bytes.other;
  const quota = num(estimate?.quota) || null;
  const largest = (books || [])
    .filter((b) => size(b.fileBlob) > 0)
    .map((b) => ({
      id: b.id,
      title: b.title || b.fileName || "Untitled",
      author: b.author || "",
      pdf: isPdf(b),
      bytes: size(b.fileBlob),
    }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, top);
  return {
    used,
    quota,
    free: quota == null ? null : Math.max(0, quota - used),
    parts: STORAGE_PARTS.map((p) => ({ ...p, bytes: bytes[p.key] })),
    largest,
    counts,
  };
}

// The share of `used` each part takes, as whole percentages for the bar's
// widths: every part that holds anything gets at least 1 %, so a small one
// still shows. Parts holding nothing get 0.
export function partShares(parts, used) {
  if (!used) return parts.map(() => 0);
  return parts.map((p) => (p.bytes > 0 ? Math.max(1, Math.round((p.bytes / used) * 100)) : 0));
}
