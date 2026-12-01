// =========================================================================
// Storage — what Ream takes up on the device, part by part, for the Settings
// screen's Storage tab (src/settings.js). Pure: src/storage.js reads every
// store (IndexedDB, localStorage, the service worker's caches) and the
// browser's own estimate, and hands the raw records here; the figures the
// screen shows come out.
//
// Files (books, PDFs, covers) are counted exactly, from their Blobs. Records
// (chapter lists, progress, stats, proofreading, settings) are sized by
// walking them — what their contents weigh, close to what the browser keeps
// for them. The browser's estimate covers the whole origin and includes its
// own bookkeeping (indexes, logs, padding), so what it reports beyond
// everything counted is shown as such, never folded into a part. The total
// is never shown smaller than the parts it is made of.
// =========================================================================

/**
 * About how many bytes a stored value takes: Blobs and buffers by their size,
 * strings by their characters (one byte each, two when any is beyond Latin-1
 * — how browsers serialise them), numbers 8, and objects as the sum of their
 * keys and values.
 */
export function approxBytes(value) {
  const seen = new WeakSet();
  const walk = (v) => {
    if (v == null || typeof v === "boolean") return 1;
    if (typeof v === "number") return 8;
    if (typeof v === "bigint") return 8;
    if (typeof v === "string") return /[Ā-￿]/.test(v) ? v.length * 2 : v.length;
    if (typeof v !== "object") return 0;
    if (typeof Blob !== "undefined" && v instanceof Blob) return v.size;
    if (v instanceof ArrayBuffer) return v.byteLength;
    if (ArrayBuffer.isView(v)) return v.byteLength;
    if (v instanceof Date) return 8;
    if (seen.has(v)) return 0;
    seen.add(v);
    let n = 0;
    if (v instanceof Map) for (const [k, x] of v) n += walk(k) + walk(x);
    else if (v instanceof Set) for (const x of v) n += walk(x);
    else if (Array.isArray(v)) for (const x of v) n += walk(x);
    else for (const k of Object.keys(v)) n += k.length + walk(v[k]);
    return n;
  };
  return walk(value);
}

const isPdf = (b) => b.format === "pdf" || b.fileBlob?.type === "application/pdf";
const blobSize = (blob) => (blob && Number.isFinite(blob.size) ? blob.size : 0);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const plural = (n, one, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
// kv and localStorage keys that belong to proofreading (src/proof.js).
const isProofKey = (k) => /^(proof-|ream-proof)/.test(String(k));

/**
 * Every part of Ream's storage, grouped as the screen shows them.
 * @param {{usage?: number, quota?: number} | null} estimate the browser's estimate, if any
 * @param {object} data the raw records:
 *   books    the books in memory (with fileBlob / coverBlob)
 *   series   the series records
 *   progress the progress records
 *   stats    the stats records ({ id: "day|bookId", … })
 *   kv       [key, value] pairs of the kv store
 *   local    [key, value] pairs of localStorage
 *   offline  { bytes, files } in the service worker's caches, or null if unknown
 *   snapshots the safety copies' records (src/backup.js)
 * @returns {{ used: number, quota: number | null, free: number | null, counted: number,
 *   groups: Array<{key: string, label: string, hint?: string, bytes: number,
 *     items: Array<{key: string, label: string, hint: string, bytes: number}>}> }}
 */
export function storageBreakdown(estimate, data = {}) {
  const books = data.books || [];
  let epub = 0,
    epubN = 0,
    pdf = 0,
    pdfN = 0,
    covers = 0,
    coversN = 0,
    details = 0;
  for (const b of books) {
    const f = blobSize(b.fileBlob);
    if (isPdf(b)) ((pdf += f), pdfN++);
    else ((epub += f), epubN++);
    const c = blobSize(b.coverBlob);
    if (c) ((covers += c), coversN++);
    // The record without its two files: chapter list, metadata, description…
    details += approxBytes({ ...b, fileBlob: null, coverBlob: null });
  }
  for (const s of data.series || []) details += approxBytes(s);

  const progress = data.progress || [];
  const stats = data.stats || [];
  const days = new Set(stats.map((r) => String(r.id ?? "").split("|")[0])).size;

  let proof = 0,
    settings = 0,
    findings = 0,
    decisions = 0;
  for (const [k, v] of data.kv || []) {
    const n = String(k).length + approxBytes(v);
    if (isProofKey(k)) {
      proof += n;
      if (k === "proof-package" && Array.isArray(v?.findings)) findings = v.findings.length;
      if (k === "proof-decisions" && v?.decisions) decisions = Object.keys(v.decisions).length;
    } else settings += n;
  }
  // localStorage keeps its strings as UTF-16.
  for (const [k, v] of data.local || []) {
    const n = (String(k).length + String(v ?? "").length) * 2;
    if (isProofKey(k)) proof += n;
    else settings += n;
  }

  const offline = data.offline;
  const snapshots = data.snapshots || [];
  const item = (key, label, hint, bytes) => ({ key, label, hint, bytes });
  const groups = [
    {
      key: "library",
      label: "Library",
      items: [
        item("epub", "Books", epubN ? plural(epubN, "EPUB") : "None", epub),
        item("pdf", "PDFs", pdfN ? plural(pdfN, "PDF") : "None", pdf),
        item("covers", "Covers", coversN ? plural(coversN, "cover") : "None", covers),
        item("details", "Book details", "Chapter lists, descriptions, series", details),
      ],
    },
    {
      key: "reading",
      label: "Your reading",
      items: [
        item(
          "progress",
          "Progress",
          progress.length ? plural(progress.length, "book") : "None yet",
          approxBytes(progress)
        ),
        item(
          "stats",
          "Reading stats",
          days ? plural(days, "day") + " of reading" : "None yet",
          approxBytes(stats)
        ),
        item(
          "proof",
          "Proofreading",
          findings || decisions
            ? [findings && plural(findings, "suggestion"), decisions && plural(decisions, "decision")]
                .filter(Boolean)
                .join(" · ")
            : "None",
          proof
        ),
        item("settings", "Settings & app state", "Reading settings, sort, last book…", settings),
        item(
          "snapshots",
          "Safety copies",
          snapshots.length
            ? `${plural(snapshots.length, "copy", "copies")} Ream took itself before updates and restores, without book files — not your backups`
            : "None yet",
          approxBytes(snapshots)
        ),
      ],
    },
    {
      key: "app",
      label: "Ream app",
      items: [
        item(
          "offline",
          "Offline files",
          offline?.files
            ? `Code, fonts and the PDF engine · ${plural(offline.files, "file")}`
            : "Not installed for offline use",
          offline?.bytes || 0
        ),
      ],
    },
  ];
  for (const g of groups) g.bytes = g.items.reduce((n, i) => n + i.bytes, 0);
  const counted = groups.reduce((n, g) => n + g.bytes, 0);

  const usage = num(estimate?.usage);
  const overhead = usage == null ? 0 : Math.max(0, usage - counted);
  groups.push({
    key: "browser",
    label: "Browser overhead",
    hint:
      usage == null
        ? "Not reported by this browser"
        : "What the browser itself uses to index and keep it all",
    bytes: overhead,
    items: [],
  });
  const used = counted + overhead;
  const quota = num(estimate?.quota) || null;
  return { used, quota, free: quota == null ? null : Math.max(0, quota - used), counted, groups };
}

/** The largest books, biggest first, at most `top`. */
export function largestBooks(books, top = 5) {
  return (books || [])
    .filter((b) => blobSize(b.fileBlob) > 0)
    .map((b) => ({
      id: b.id,
      title: b.title || b.fileName || "Untitled",
      author: b.author || "",
      pdf: isPdf(b),
      bytes: blobSize(b.fileBlob),
    }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, top);
}

// The share of `used` each part takes, as whole percentages for the bar's
// widths: every part that holds anything gets at least 1 %, so a small one
// still shows. Parts holding nothing get 0.
export function partShares(parts, used) {
  if (!used) return parts.map(() => 0);
  return parts.map((p) => (p.bytes > 0 ? Math.max(1, Math.round((p.bytes / used) * 100)) : 0));
}
