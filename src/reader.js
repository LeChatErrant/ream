// =========================================================================
// READER — the reading surface (epub.js rendition), the chapter drawer, the
// per-chapter resume chip, and the end-of-chapter navigation injected into each
// chapter document. This module owns the live epub.js Book/rendition and the
// reading position bookkeeping; the router drives it via renderReader /
// destroyRendition / setCurrentBook.
// =========================================================================
import ePub, { Contents } from "epubjs";
import { whenOpen } from "./epub.js";
// The reader theme is inlined into the JS bundle (not fetched per chapter) and
// injected as a <style> element into each chapter document via a content hook.
// Registering it as an external URL made epub.js drop a <link> into every
// chapter iframe, fetched afresh on each chapter change -- a visible flash of
// unstyled (dark-on-dark) text online, and permanently dark text offline
// (that in-iframe request never hit the service-worker precache).
import {
  injectReaderTheme, injectReaderPrefs, mountReaderPrefs, unmountReaderPrefs, restyleReader,
  readerPageColor, readerLayoutKey, samePixelLayout, pdfColors, pdfView,
} from "./readerprefs.js";
import { el, h, svg, ICON, coverUrlFor, DESK, WIDE } from "./dom.js";
import {
  progressMap, ui, bookById, seriesById, saveUi, putProgress, stashPendingProgress,
} from "./state.js";
import {
  baseHref, chapterCount, chapterDisplay, readableChapters, frontMatterEntries, isFrontMatter, markEarlierDone,
  flatten, stepEntry, CHAPTER_DONE_PCT, MIN_SCROLL_PCT,
} from "./lib/chapters.js";
import { parseChapterLabel, stripVolume, paragraphSizing, chapterTextSize } from "./lib/text.js";
import {
  chapterProgress, bookPercent, volumeChapterOffset, volumeNumber, nextVolume,
  seriesVolumes, displayTitle, absChapterNum, volumeFirstAbs, volumeLastAbs,
} from "./reading.js";
import { go, openInfo, openSeries, watchActivation } from "./router.js";
import { addVolumeToSeries, chaptersWithSpine } from "./import.js";
import { dbPut } from "./db.js";
import { PDF_CHAPTERS_VERSION, remapPdfProgress } from "./lib/pdf.js";
import { scrollReaderMark } from "./brand.js";
import {
  proofChapter, proofState, onProofChange, setProofEnabled, openCorrections, openBookCorrections,
  importProofreading, exportProofreading, removePackage, openProofPanel, PROOF_ICON, pickAndImport, canPickFiles,
  prepareExport, exportVia, correctSelection, proofTitle, proofTitleStamp,
} from "./proof.js";
import { showConfirmSheet } from "./sheets.js";
import { soulSeaFor, openSoulSea, soulSeaBadge } from "./soulsea.js";
import {
  setChrome, holdChrome, releaseChrome, applyChromeInsets, chromeTap,
  chromeChapter, chromeScrolled, isAway,
} from "./readbar.js";
import { keepAwake, releaseWakeLock } from "./device.js";
import { noteActivity, endSession, creditProgress, setChapter, noteBookFinished } from "./stats.js";
import { ensureWordCount, hasCurrentWordCount } from "./lib/wordcount.js";

// A saved reading spot (an epub.js CFI) counts the chapter's elements and
// characters as they were on screen, proofreading's marks and fixes included.
// A chapter reopens before those are applied again, so a spot past a wrapped
// block can point one paragraph on, at an offset that paragraph doesn't have.
// epub.js throws resolving it, midway through displaying the chapter: the
// chapter is never shown, and as Continue replays the same spot, it opens on a
// blank page every time. Such a spot resolves to the chapter's top instead; the
// exact saved offset (restoreScrollAfter) then takes you back to it.
const locationOf = Contents.prototype.locationOf;
Contents.prototype.locationOf = function (...args) {
  try {
    return locationOf.apply(this, args);
  } catch (err) {
    console.warn("Reading spot doesn't fit the chapter:", err);
    return { left: 0, top: 0 };
  }
};

let book = null; // live epub.js Book
let rendition = null;
let currentBook = null; // the library book being read
let flatToc = [];
let tocExtras = []; // the book's hidden pages (cover, contents, notes…), shown in a drawer group
let tocExtrasOpen = false; // is that drawer group expanded?
let currentHref = null;
let tocAnchoredHref = null; // chapter the drawer list was last scrolled to
let progressContainer = null; // the epub.js scroller the chapter-progress line listens to
// Per-chapter resume chip: the chapters the reader has dismissed it for this
// session, plus the live chip element and the chapter it belongs to.
let resumeDismissed = new Set();
let resumeChipEl = null;
let resumeChipHref = null;
let resumeChipTargetPct = null; // the % the chip points to; once reading passes it the chip retires
// Where the current chapter first appeared, so we can measure how far the reader
// scrolled from there (see MIN_SCROLL_PCT) before crediting any progress — and,
// for the stats, whether it's a re-read: finished before, and not just reopened
// at its end. `seen`: how far that re-read has got (%).
let chapterEntryBaseline = { href: null, pct: 0 };
// True while a resume is still settling the scroll onto the saved spot. epub.js
// fires `relocated` for the transient positions it passes through on the way
// there (and for our own corrective scrolls); persisting those would overwrite
// the good saved position with a half-restored one — a backward drift that then
// sticks for every later open. So while this is set, `relocated` updates the UI
// but does not persist. Explicit flushes (lock/app-switch) still persist.
let restoreActive = false;

// The library book being read, and the destroy hook the router calls when it
// leaves the reader route.
export const setCurrentBook = (b) => { currentBook = b; };
export const hasRendition = () => !!rendition;
// Back in the app with a book open: you're reading again from now, not from the
// first scroll.
export function resumeReading() {
  if (rendition && document.getElementById("app").dataset.route === "reader") noteActivity(currentBook?.id);
}
// In place of the text when the book can't be opened: what happened, and the
// way back to the library.
function showReaderError(err) {
  console.warn("Could not open the book", err);
  destroyRendition();
  updateChapterTitle(null);
  el.btnPrev.disabled = el.rbPrev.disabled = true;
  el.btnNext.disabled = el.rbNext.disabled = true;
  el.viewer.replaceChildren(
    h(
      "div",
      { class: "reader-error", role: "alert" },
      h("p", { class: "reader-error__title" }, "This book couldn’t be opened"),
      h(
        "p",
        { class: "reader-error__body" },
        err?.reason === "timeout"
          ? "It took too long to open. Try again, or re-import the file if it keeps happening."
          : "The stored file looks damaged. Delete it from the library and import it again."
      ),
      h("button", { class: "pill-btn", onclick: () => go({ route: "library" }) }, "Back to library")
    )
  );
}

export function destroyRendition() {
  // The chip belongs to this rendition's chapter: drop it (and its state) too.
  hideResumeChip();
  if (picked) setPicked(null);
  releaseWakeLock();
  endSession("left");
  unmountReaderPrefs();
  if (rendition) {
    teardown(rendition);
    rendition = null;
    book = null;
  }
}

// Tear a rendition down even if it hasn't finished starting — leaving the
// reader (Back, the drawer's Library row) moments after opening a book. epub.js
// queues the rendition's start and first display behind the book's opening;
// destroyed first, those still ran later against the gone book and threw, and
// destroying a view manager that never rendered threw too. Clearing the queue
// drops the pending work; anything half-built is just discarded.
function teardown(r) {
  try {
    r.q?.clear?.();
  } catch {}
  try {
    r.destroy();
  } catch {
    /* never fully started — nothing left to tear down */
  }
}

// The content iframe's document (the epub chapter). Used to wait for its web
// font to load before trusting its layout height. Version-independent: read the
// iframe straight off the scroll container rather than via getContents().
function readerContentDoc() {
  try {
    return rendition?.manager?.container?.querySelector("iframe")?.contentDocument || null;
  } catch (_) {
    return null;
  }
}

// A saved pixel offset is only exact in the text layout it was measured in
// (typeface, size, spacing… — src/readerprefs.js); after a change the CFI alone
// places you. Spots saved before those settings existed have no `layout` and
// match the defaults.
const sameLayout = (st) => samePixelLayout(st?.layout);

// After a resume display() settles, correct the chapter view to the exact saved
// pixel offset. epub.js positions to the CFI's top-of-viewport word, which can
// collapse to a paragraph's start and leave you "a bit before" where you were;
// reapplying the raw scrollTop removes that drift.
//
// The hard part is *when* the layout is final. The book face loads per chapter
// document, so a fresh load — which a *long* phone-lock forces, once the OS
// discards the suspended page — first lays the chapter out in the fallback
// serif's metrics, then reflows once the face arrives. epub.js also sizes the
// view asynchronously. Any correction applied before all that settles is against
// the wrong height, and the later reflow leaves the resume a variable distance
// *above* the saved spot — the "after a long lock it goes back before where I
// was" bug. `fonts.ready` is not a reliable gate (it can resolve before a lazily
// requested face is even fetched), so instead of guessing a moment we hold the
// target pinned: re-assert the saved offset every frame until the layout stops
// changing, then a moment longer, capped by a hard deadline. Clamping to the
// live scrollHeight each frame means a still-growing chapter climbs to the exact
// saved offset as its final height arrives. We stop the instant the reader
// actually interacts (touch / wheel / key / pointer) so an active reader is
// never yanked — a short lock keeps the page in memory and never runs this.
const RESTORE_MAX_MS = 4000; // hard cap on how long we keep correcting
const RESTORE_STABLE_MS = 400; // layout must hold this long before we let go
// Bumped by each restore: an older one still running (its chapter was redrawn
// before it settled) stops, and leaves the gate to the newer one.
let restoreRun = 0;
function restoreScrollAfter(shown, scrollTop) {
  const run = ++restoreRun;
  restoreActive = true;
  holdChrome(RESTORE_MAX_MS + 1000); // the settling scrolls aren't the reader's
  Promise.resolve(shown)
    .then(() => {
      if (run !== restoreRun) return;
      const c = rendition?.manager?.container;
      if (!c) {
        restoreActive = false;
        return;
      }

      let interacted = false;
      const markInteracted = () => {
        interacted = true;
      };
      const targets = [c, readerContentDoc()].filter(Boolean);
      const evs = ["wheel", "touchstart", "keydown", "pointerdown"];
      for (const t of targets) for (const e of evs) t.addEventListener(e, markInteracted, { passive: true });

      const start = performance.now();
      let lastHeight = -1;
      let stableSince = 0;
      const finish = () => {
        for (const t of targets) for (const e of evs) t.removeEventListener(e, markInteracted);
        if (run !== restoreRun) return;
        // One last persist of where we actually landed, then reopen the gate so
        // ordinary scroll-driven saves resume from the correct position.
        restoreActive = false;
        releaseChrome();
        try {
          const loc = rendition?.location;
          if (loc?.start) saveReadingLocation(loc);
        } catch (_) {}
      };
      const tick = (now) => {
        if (run !== restoreRun || interacted || !c.isConnected || !rendition) return finish();
        const max = Math.max(0, c.scrollHeight - c.clientHeight);
        const y = Math.min(scrollTop, max);
        if (y > 0) c.scrollTop = y;
        // Consider the layout settled once its scrollable height (which the font
        // swap and epub.js's sizing both change) has held steady for a beat.
        if (max === lastHeight) {
          if (!stableSince) stableSince = now;
        } else {
          lastHeight = max;
          stableSince = 0;
        }
        const settled = stableSince && now - stableSince >= RESTORE_STABLE_MS && y >= scrollTop;
        if (settled || now - start >= RESTORE_MAX_MS) return finish();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })
    .catch(() => {
      if (run === restoreRun) restoreActive = false;
    });
}

// Persist an epub.js location as the current reading position. Called on every
// `relocated` while scrolling, and once more when the app is backgrounded so
// the freshest position survives. Pure persistence — no DOM/view updates, so it
// is safe to run while the reader is hidden.
function saveReadingLocation(location) {
  const lib = currentBook;
  if (!lib || !location?.start) return;
  const idx = typeof location.start.index === "number" ? location.start.index : 0;
  const href = baseHref(location.start.href || currentHref);
  const prev = progressMap[lib.id];
  // Exact pixel scroll within the current chapter's view. The CFI alone snaps to
  // the top-of-viewport word (and can collapse to a paragraph's start), which
  // lands the resume "a bit before" where you were; pairing it with the raw
  // scrollTop lets restore correct to the exact spot (same device/font, no
  // images → the offset is stable between save and restore).
  const scrollTop = Math.round(rendition?.manager?.container?.scrollTop || 0);

  // Progress within the chapter you're on (0–100). Not every layout exposes it;
  // when it's missing we keep whatever we already had for this chapter.
  const disp = location.start.displayed;
  const rawPct =
    disp && disp.total ? Math.min(100, Math.max(0, Math.round((disp.page / disp.total) * 100))) : null;

  // Fold this position into the per-chapter map. pct only ever rises; the stored
  // cfi tracks the furthest point (so the per-chapter resume lands where you got
  // to, not where you scrolled back to); done is sticky once the end is reached.
  const chapters = { ...(prev?.chapters || {}) };
  // Just jumped to the chapter's top / end (readbar.js): you're looking,
  // not reading — keep where you are below, but credit the chapter nothing yet.
  if (href && !isAway(href)) {
    // Baseline the position each time a fresh chapter appears, then require the
    // reader to have moved MIN_SCROLL_PCT past it before crediting anything — so
    // merely opening a chapter (or a short, one-screen one) never self-completes
    // and never arms the resume chip. A chapter already in progress keeps
    // updating regardless.
    const cur = chapters[href];
    if (chapterEntryBaseline.href !== href) {
      const pct = rawPct ?? 0;
      const reread = !!cur?.done && pct < CHAPTER_DONE_PCT;
      // Opened at its top, the first screen is part of what's read.
      chapterEntryBaseline = { href, pct, reread, seen: scrollTop < 200 ? 0 : pct };
    }
    const scrolled = rawPct == null ? 0 : rawPct - chapterEntryBaseline.pct;
    const { reread, seen } = chapterEntryBaseline;
    setChapter({ href, label: (chapterLabelFor(href) || "").trim() || href, reread });
    if (reread && scrolled >= MIN_SCROLL_PCT && rawPct > seen) {
      const end = rawPct >= CHAPTER_DONE_PCT;
      creditProgress(lib, href, seen, rawPct, end);
      chapterEntryBaseline.seen = end ? 100 : rawPct;
    }
    const started = (cur && (cur.pct || 0) > 0) || scrolled >= MIN_SCROLL_PCT;
    if (started) {
      const base = cur || { pct: 0, cfi: null, done: false };
      const pct = rawPct == null ? base.pct || 0 : Math.max(base.pct || 0, rawPct);
      const advanced = rawPct != null && rawPct >= (base.pct || 0);
      const done = base.done || (pct >= CHAPTER_DONE_PCT && scrolled >= MIN_SCROLL_PCT);
      // Reading stats: the words of the stretch just read (stats.js).
      // A chapter already done credits nothing more: its end was credited
      // whole when it became done, and a re-read is credited above.
      if (!reread) creditProgress(lib, href, base.done ? 100 : base.pct, pct, done && !base.done);
      chapters[href] = {
        pct,
        cfi: advanced && location.start.cfi ? location.start.cfi : base.cfi || location.start.cfi || null,
        // Keep scrollTop paired with the cfi it was captured at: refresh both
        // when advancing, keep both when scrolled back.
        scrollTop: advanced ? scrollTop : base.scrollTop ?? scrollTop,
        // …and the text layout that offset was measured in (readerprefs.js).
        layout: advanced ? readerLayoutKey() : (base.layout ?? readerLayoutKey()),
        done,
      };
      // Chapter skipping: finishing a chapter completes every earlier one too.
      if (done && !base.done) markEarlierDone(lib, href, chapters);
    }
  }

  // A book is finished once every readable chapter is done; the flag is sticky.
  const total = chapterCount(lib);
  const readableHrefs = readableChapters(lib.chapters || []).map((e) => baseHref(e.href));
  const nDone = readableHrefs.filter((h) => chapters[h]?.done).length;
  const finished = prev?.finished || (total > 0 && nDone >= total);
  if (finished && !prev?.finished) noteBookFinished(lib.id);

  const rec = {
    bookId: lib.id,
    cfi: location.start.cfi || null, // book-level resume: where you are right now
    href, // chapter the cfi/scrollTop above belong to, so resume can tell a real
    // in-progress chapter (has a `chapters[href]` entry) from a sub-threshold
    // dip that never crossed MIN_SCROLL_PCT (see restore gate in renderReader)
    scrollTop, // exact in-chapter offset, paired with cfi (see above)
    layout: readerLayoutKey(), // the text layout scrollTop was measured in
    chapterPct: rawPct, // how far into the chapter that spot is (re-read resume)
    chapterIndex: idx,
    chapterLabel: chapterLabelFor(href) || prev?.chapterLabel || "",
    chapters,
    finished,
    updatedAt: Date.now(),
  };
  putProgress(rec);
  ui.lastReadBookId = lib.id;
  saveUi();
  return rec;
}

// Flush the reading position when the app is backgrounded (phone lock or
// app-switch). The scroll-driven `relocated` save is throttled, so without this
// a spot reached moments before locking could be lost. `currentLocation()`
// recomputes from the live DOM, giving a fresher position than the last event.
// Pure save — it never moves the view. Also run when leaving the reader
// (router), and skipped while a resume is still settling: the half-restored
// spot on screen then isn't where you were (restoreScrollAfter saves the landing).
export function flushReadingPosition() {
  if (!rendition || restoreActive || document.getElementById("app").dataset.route !== "reader") return;
  try {
    let loc = rendition.currentLocation();
    if (loc && typeof loc.then === "function") loc = null; // async manager; skip
    if (!loc?.start) loc = rendition.location; // fall back to last known
    if (loc?.start) {
      // Mirror the freshest record to localStorage synchronously so it survives
      // an OS suspend that could drop the async IndexedDB write (see above).
      const rec = saveReadingLocation(loc);
      if (rec) stashPendingProgress(rec);
    }
  } catch (err) {
    console.warn("Position flush failed:", err);
  }
}

// `startHref` opens a chapter at its top (offering its resume chip);
// `atHref` opens it at its own saved spot — the ⚑ furthest-read links.
export async function openBook(id, { withDrawer = false, startHref = null, atHref = null } = {}) {
  const lib = bookById(id);
  if (!lib) return;
  currentBook = lib;
  go({ route: "reader", id });
  await renderReader(lib, startHref, atHref);
  if (withDrawer) openDrawer();
}

// A PDF imported before its chapters were worked out the current way has just
// had them redone (openPdfBook): keep them, carry the reading progress over
// to them, and drop the word count cached per old chapter (it's recounted).
async function keepNewPdfChapters(lib, opened) {
  lib.chapters = opened.rechaptered;
  lib.chaptersVersion = PDF_CHAPTERS_VERSION;
  lib.spineCount = opened.sections.length;
  delete lib.wordCountVersion;
  await dbPut("books", lib).catch(() => {});
  const prev = progressMap[lib.id];
  if (prev) await putProgress(remapPdfProgress(prev, opened.sections)).catch(() => {});
  flatToc = readableChapters(lib.chapters);
  tocExtras = frontMatterEntries(lib);
  renderToc();
  updateDrawerBook();
}

export async function renderReader(lib, startHref = null, atHref = null) {
  if (rendition) {
    teardown(rendition);
    rendition = null;
  }
  el.viewer.innerHTML = "";
  currentHref = null;
  tocAnchoredHref = null;
  // Fresh book: forget any resume-chip dismissals and clear a stale chip.
  resumeDismissed = new Set();
  hideResumeChip();
  restoreActive = false; // never carry a settling-restore flag across books
  chapterEntryBaseline = { href: null, pct: 0 };
  setChapter(null);
  updateChapterTitle(null);
  el.topTitle.textContent = displayTitle(lib);
  document.title = displayTitle(lib);
  applyDock();
  // Reading stats credit words per chapter, so count this book's chapters in
  // the background once the first page has settled (a no-op once cached).
  if (!hasCurrentWordCount(lib)) setTimeout(() => ensureWordCount(lib).catch(() => {}), 4000);
  el.topbar.style.setProperty("--chapter-pct", "0%");
  setChrome(true);

  // Populate the drawer (current book + chapters) immediately from stored
  // metadata, so the menu is usable the moment it opens — independent of how
  // long epub.js takes to lay out the first chapter.
  flatToc = readableChapters(lib.chapters || []);
  tocExtras = frontMatterEntries(lib);
  tocExtrasOpen = false;
  renderToc();
  updateDrawerBook();

  const buffer = await lib.fileBlob.arrayBuffer();
  const isPdf = lib.format === "pdf";
  if (isPdf) {
    // A PDF reads through PdfBook / PdfRendition (pdf.js), shaped like
    // epub.js's book and rendition so everything below works on it as is.
    let opened;
    try {
      opened = await (await import("./pdf.js")).openPdfBook(buffer, lib);
    } catch (err) {
      if (currentBook === lib && document.getElementById("app").dataset.route === "reader") showReaderError(err);
      return;
    }
    // Left the reader (or opened another book) while PDF.js was loading.
    if (currentBook !== lib || document.getElementById("app").dataset.route !== "reader" || rendition) {
      opened.destroy();
      return;
    }
    book = opened;
    if (opened.rechaptered) await keepNewPdfChapters(lib, opened);
    rendition = book.renderTo("viewer", { zoom: lib.pdfZoom || 1, colors: pdfColors(), view: pdfView() });
    // A pinch (or Ctrl/⌘ + scroll) sets the zoom; it's kept per book.
    rendition.on("zoomed", (z) => {
      lib.pdfZoom = z;
      dbPut("books", lib).catch(() => {});
    });
  } else {
    book = ePub(buffer);
    rendition = book.renderTo("viewer", {
      flow: "scrolled-doc",
      manager: "default",
      width: "100%",
      height: "100%",
      spread: "none",
      allowScriptedContent: false,
    });
    // A stored book that no longer opens (a damaged file) would otherwise
    // leave a blank page with nothing to say why.
    const opening = book;
    whenOpen(opening).catch((err) => {
      if (book === opening) showReaderError(err);
    });
  }
  // The reading settings (src/readerprefs.js). Mounted before the first
  // chapter renders so its content hooks know the format.
  mountReaderPrefs(
    {
      getContainer: () => rendition?.manager?.container,
      getContents: () => rendition?.getContents?.() || [],
      savePosition: flushReadingPosition,
      // A PDF's pages, redrawn in the current colours and page view.
      setPdfView: isPdf ? () => rendition?.setPageView?.({ colors: pdfColors(), view: pdfView() }) : null,
      getLang: () => book?.packaging?.metadata?.language || "",
    },
    { pdf: isPdf }
  );
  // Critical page background as a rules theme so it's applied the instant the
  // view is created; the full reading theme is injected inline per chapter by
  // injectReaderTheme (content hook, before the view is shown, readerprefs.js)
  // so there is no per-chapter fetch — no flash, and it works fully offline.
  rendition.themes.default({ "html, body": { background: `${readerPageColor()} !important` } });
  rendition.hooks.content.register(injectReaderTheme);
  // The reader's own settings override the theme, so they go in right after it.
  rendition.hooks.content.register(injectReaderPrefs);
  rendition.hooks.content.register(evenOutTypeSizes);
  // Before the chapter-end card, so it snapshots only the story's paragraphs.
  if (!isPdf) rendition.hooks.content.register((contents) => proofChapter(contents, currentBook, spineHref(contents)));
  if (!isPdf) rendition.hooks.content.register(watchSelection);
  rendition.hooks.content.register(prepareChrome);
  rendition.hooks.content.register(injectChapterNav);
  rendition.hooks.content.register(forwardChapterKeys);
  // A tap on the page is a user activation too (router.js: when history may grow).
  rendition.hooks.content.register((contents) => watchActivation(contents.document));

  el.btnPrev.disabled = el.rbPrev.disabled = false;
  el.btnNext.disabled = el.rbNext.disabled = false;
  mountProofControls();
  mountPdfControls(lib);
  mountSoulSeaButton(lib);

  // A chapter tapped in the Chapters screen wins; otherwise resume the saved
  // position, falling back to the first real chapter (skipping the epub's own
  // front matter that our chrome already covers).
  const p = progressMap[lib.id];
  // Resolve which chapter the book-level position belongs to: `p.href` covers
  // records saved from here on; older records (saved before that field
  // existed) are matched back to an href via their chapterLabel instead.
  const resumeHref = p?.href || (p?.chapterLabel && flatToc.find((e) => e.label === p.chapterLabel)?.href);
  const chapterKey = resumeHref && baseHref(resumeHref);
  const chapterState = chapterKey && p?.chapters?.[chapterKey];
  // Resume using the chapter's OWN tracked position (the same furthest-point
  // cfi/scrollTop the resume chip is armed from) rather than the book-level
  // cfi/scrollTop, which is just "wherever you last were" and gets overwritten
  // on every relocate — including a sub-MIN_SCROLL_PCT dip that never earns a
  // `chapters[href]` entry (and so never arms the chip either). Trusting that
  // raw position for such a chapter would land mid-paragraph or force-scroll
  // past its top padding, making a barely-opened chapter look squished on
  // "Continue". A chapter with no chapters[] entry yet (or one seeded/migrated
  // without a precise cfi) resumes by its plain href instead — like tapping it
  // in the Chapters screen, landing at its natural top.
  // …except in a chapter you'd already finished: you're re-reading it, and its
  // own position is the furthest point from the first read (it only moves
  // forward), so it would drop you at the old end, or at the top if it was
  // completed by skipping ahead. There the book-level spot is where you are —
  // when it's really into the chapter; near the top, open the top as above.
  const reread =
    chapterState?.done &&
    p.cfi &&
    p.href &&
    baseHref(p.href) === chapterKey &&
    (p.chapterPct ?? 0) >= MIN_SCROLL_PCT;
  const atState = atHref ? p?.chapters?.[baseHref(atHref)] : null;
  const resume = atHref ? atState?.cfi || atHref : reread ? p.cfi : chapterState?.cfi || resumeHref;
  const resumeAt = atHref ? atState : reread ? p : chapterState;
  // A chapter tapped in the list/drawer opens at its top and offers the
  // per-chapter resume chip; the book-level "Continue" restores the exact spot.
  const showOpening = () => {
    if (startHref) return displayChapterTop(startHref);
    // A saved position (a CFI, or a PDF's pdf:page:frac) lands on its exact
    // spot. A plain chapter href is opened at the chapter's top, without its
    // #fragment: many epubs point their TOC at the heading's id, and landing on
    // that anchor scrolls past the chapter's top padding, so a volume opened
    // from the drawer's chips (or an unread book's Continue) looked already
    // scrolled. Same as a chapter tapped in the list (displayChapterTop).
    // A spot saved at the very top of its chapter (scrollTop 0) is opened as
    // that top too: its CFI names the chapter's first element (the heading), and
    // displaying it lands on that element, past the top padding. Such a spot
    // can still pass the re-read gate above, as chapterPct counts screens, so
    // a long chapter's top already reads ~10–15 % on a phone.
    const atTop = resumeAt && resume === resumeAt.cfi && resumeAt.scrollTop === 0 && /^epubcfi\(/.test(resume);
    const target = atTop ? (atHref ? atHref : chapterKey) : resume || flatToc[0]?.href;
    const isPosition = /^(epubcfi\(|pdf:)/.test(target || "");
    const shown = rendition.display(target ? (isPosition ? target : baseHref(target)) : undefined);
    if (atTop) return;
    if (resumeAt && resume === resumeAt.cfi && resumeAt.scrollTop > 0 && sameLayout(resumeAt)) {
      restoreScrollAfter(shown, resumeAt.scrollTop);
    }
  };
  showOpening();
  // A window resize (Android fires them as the keyboard or the system bars
  // settle) makes epub.js tear the chapter view down and redraw it at the last
  // reported location. Until the opening chapter has reported one, there is
  // nothing to redraw: the half-built chapter is dropped and the page stays
  // blank. So open it again ourselves.
  rendition.on("resized", () => {
    if (!rendition?.location?.start) showOpening();
  });

  // Refine the chapter list once the live navigation resolves (accurate hrefs).
  // Spine documents the TOC leaves out get entries of their own (see
  // chaptersWithSpine); a book imported before that existed picks them up here
  // and keeps them, so its info page and counts see them too.
  const opened = book;
  Promise.all([book.loaded.navigation, book.ready])
    .then(([nav]) => chaptersWithSpine(opened, flatten(nav.toc), lib.chapters))
    .then((full) => {
      if (opened !== book) return;
      flatToc = readableChapters(full);
      tocExtras = full.filter((e) => !flatToc.includes(e));
      renderToc();
      updateChapterTitle(currentHref);
      const key = (list) => (list || []).map((e) => `${e.href}|${e.label}`).join("\n");
      if (key(full) !== key(lib.chapters)) {
        lib.chapters = full;
        dbPut("books", lib).catch(() => {});
      }
    })
    .catch(() => {});

  rendition.on("relocated", (location) => {
    currentHref = location?.start?.href || null;
    // A move to a different chapter retires a resume chip meant for the old one.
    if (resumeChipHref && baseHref(currentHref) !== resumeChipHref) hideResumeChip();
    // Same chapter: once reading reaches (or passes) the spot the chip points
    // to, you're no longer "behind" it, so the chip retires itself.
    else if (resumeChipHref && resumeChipTargetPct != null) {
      const disp = location?.start?.displayed;
      const rawPct = disp && disp.total ? Math.round((disp.page / disp.total) * 100) : null;
      if (rawPct != null && rawPct >= resumeChipTargetPct) hideResumeChip();
    }
    // Re-render the drawer list so read-state and the highlight track the move.
    renderToc();
    updateChapterTitle(currentHref);
    updateSteps();
    trackChapterProgress();
    // While a resume is still settling, don't persist the transient positions
    // epub.js reports on the way to the saved spot — they would overwrite the
    // good position with a half-restored one. restoreScrollAfter persists the
    // final landing itself once the layout stops moving.
    if (!restoreActive) saveReadingLocation(location);
    updateDrawerBook();
  });

  updateDrawerBook();
}

// Current-book block + volume switcher in the drawer.
function updateDrawerBook() {
  const lib = currentBook;
  if (!lib) {
    el.drawerBook.hidden = true;
    return;
  }
  el.drawerBook.hidden = false;
  const url = coverUrlFor(lib);
  if (url) {
    el.drawerCover.src = url;
    el.drawerCover.hidden = false;
  } else {
    el.drawerCover.hidden = true;
  }
  el.drawerBookTitle.textContent = displayTitle(lib);

  // Tapping the book block returns to its info page — the series page for a
  // volume, or the standalone book's own info page.
  el.drawerBook.classList.add("drawer-book--link");
  el.drawerBook.onclick = () => {
    closeDrawer();
    if (lib.seriesId && seriesById(lib.seriesId)) openInfo("series", lib.seriesId);
    else openInfo("book", lib.id);
  };

  const p = progressMap[lib.id];
  const n = p ? absChapterNum(lib, p) : volumeFirstAbs(lib);
  const total = volumeLastAbs(lib);
  el.drawerBookSub.textContent = `${n} of ${total.toLocaleString()} · ${bookPercent(lib)} %`;

  // Volume switcher for a book inside a series.
  el.drawerVolumes.innerHTML = "";
  if (lib.seriesId) {
    const s = seriesById(lib.seriesId);
    const vols = seriesVolumes(s);
    if (vols.length > 1) {
      el.drawerVolumes.hidden = false;
      for (const b of vols) {
        el.drawerVolumes.append(
          h(
            "button",
            {
              class: "vol-chip" + (b.id === lib.id ? " vol-chip--current" : ""),
              onclick: () => {
                closeDrawer();
                if (b.id !== lib.id) openBook(b.id);
              },
            },
            "Vol. " + volumeNumber(s, b)
          )
        );
      }
      return;
    }
  }
  el.drawerVolumes.hidden = true;
}

// The drawer lists every chapter of the current book (the current volume, for
// a book inside a series). The list scrolls within the drawer and is scrolled
// to the current chapter on open via highlightToc. Completed chapters are dimmed
// with a check; a chapter opened partway shows its % ; the chapter you're on
// keeps its highlight (via highlightToc). Read-state comes from the per-chapter
// map, so jumping back never un-checks a chapter and opening one never completes
// it. For a book inside a series the rows carry absolute numbers, so "Ch. 351"
// in vol. 2 stays "Ch. 351".
function renderToc() {
  // Docked (desktop) the list stays on screen while you read, so a rebuild must
  // not yank it back from wherever you scrolled it — it re-anchors only when
  // the chapter changes. (Hidden in the phone drawer, it always re-anchors.)
  const keepScroll = isDocked() && baseHref(currentHref) === tocAnchoredHref ? el.tocList.scrollTop : null;
  el.tocList.innerHTML = "";
  const total = flatToc.length;
  if (!total) return;
  const inSeries = !!(currentBook?.seriesId && seriesById(currentBook.seriesId));
  const offset = inSeries ? volumeChapterOffset(currentBook) : 0;
  for (let i = 0; i < total; i++) {
    const raw = flatToc[i];
    const entry = { ...raw, label: proofTitle(currentBook, raw.href, raw.label) };
    const text = entry.label || "Untitled";
    // In a series the row leads with the absolute number, so strip an embedded
    // "Chapter N:" from the title to avoid "96 · Chapter 96: Exile". Standalone
    // rows carry no number column, so they keep the full label.
    const { num, title } = chapterDisplay(entry, offset + i + 1);
    const label = inSeries ? `${num} · ${title || text}` : text;
    const st = chapterProgress(currentBook, entry.href);
    const read = !!st?.done;
    const reading = !read && (st?.pct || 0) > 0;
    const cls =
      "toc-item" +
      (entry.depth ? " depth-" + Math.min(entry.depth, 2) : "") +
      (read ? " toc-item--read" : reading ? " toc-item--reading" : "");
    const btn = h(
      "button",
      { dataset: { href: entry.href }, class: cls },
      h("span", { class: "toc-item__label" }, label),
      read
        ? h("span", { class: "toc-item__check" }, svg(ICON.check))
        : reading
        ? h("span", { class: "toc-item__pct" }, `${st.pct} %`)
        : null
    );
    btn.addEventListener("click", () => {
      displayChapterTop(entry.href);
      closeDrawer();
    });
    el.tocList.append(h("li", null, btn));
  }
  renderTocExtras();
  highlightToc(currentHref, keepScroll);
}

// The drawer's "Notes & extras" group — the epub's hidden pages (cover,
// contents, notes, afterword…), collapsed at the bottom so the chapter list
// stays clean while every page stays reachable mid-read. Mirrors the group on
// the full Chapters screen.
function renderTocExtras() {
  if (!tocExtras.length) return;
  const head = h(
    "button",
    { class: "toc-extras__head" + (tocExtrasOpen ? " toc-extras--open" : ""), "aria-expanded": String(tocExtrasOpen) },
    h("span", { class: "toc-extras__chev" }, svg(ICON.chevron)),
    h("span", { class: "toc-extras__label" }, "Notes & extras"),
    h("span", { class: "toc-extras__count" }, String(tocExtras.length))
  );
  const rowLis = tocExtras.map((e) => {
    const b = h(
      "button",
      { dataset: { href: e.href }, class: "toc-item toc-item--extra" },
      h("span", { class: "toc-item__label" }, (proofTitle(currentBook, e.href, e.label) || "Untitled").trim())
    );
    b.addEventListener("click", () => {
      displayChapterTop(e.href);
      closeDrawer();
    });
    const li = h("li", null, b);
    li.hidden = !tocExtrasOpen;
    return li;
  });
  head.addEventListener("click", () => {
    tocExtrasOpen = !tocExtrasOpen;
    head.classList.toggle("toc-extras--open", tocExtrasOpen);
    head.setAttribute("aria-expanded", String(tocExtrasOpen));
    rowLis.forEach((li) => (li.hidden = !tocExtrasOpen));
  });
  el.tocList.append(h("li", { class: "toc-extras" }, head));
  rowLis.forEach((li) => el.tocList.append(li));
}
// How many chapters of already-read context to keep above the current one when
// the drawer settles, so the current chapter always lands near the top with a
// short lead-in — the same framing whether you resumed at your furthest point
// or jumped back into an earlier chapter.
const TOC_LEAD = 2;
function highlightToc(href, keepScroll = null) {
  const current = baseHref(href);
  let match = null;
  el.tocList.querySelectorAll("button").forEach((btn) => {
    const is = baseHref(btn.dataset.href) === current;
    btn.classList.toggle("current", is);
    if (is) match = btn;
  });
  if (keepScroll != null) {
    el.tocList.scrollTop = keepScroll;
    return;
  }
  if (!match) return;
  tocAnchoredHref = current;
  // Top-align the row TOC_LEAD chapters before the current one. Using the
  // rect delta (rather than offsetTop) keeps this correct even while the drawer
  // is still translated off-screen, and regardless of the offset parent.
  const rows = [...el.tocList.children];
  const li = match.closest("li");
  const anchor = rows[Math.max(0, rows.indexOf(li) - TOC_LEAD)] || li;
  el.tocList.scrollTop += anchor.getBoundingClientRect().top - el.tocList.getBoundingClientRect().top;
}
function chapterLabelFor(href) {
  const current = baseHref(href);
  for (const e of flatToc) if (baseHref(e.href) === current) return proofTitle(currentBook, e.href, e.label || "") || "";
  // A hidden extra page (notes, contents…) still names itself in the top bar.
  for (const e of tocExtras) if (baseHref(e.href) === current) return (proofTitle(currentBook, e.href, e.label || "") || "").trim();
  return null;
}
// Which ordered list stepping stays within for a given page: the readable
// chapters, or — only once you've manually opened one — the extras. Keeping the
// two apart is what keeps the extras out of the normal reading flow: prev/next
// on a chapter never wanders into the notes, and prev/next on an extra stays
// among the extras.
function navContextFor(href) {
  const cur = baseHref(href);
  // Readable chapters win when a spine file holds both a chapter and an extra
  // (e.g. a licence appended to the last chapter): such a page reads as a
  // chapter, so its prev/next stays among the chapters.
  if (flatToc.some((e) => baseHref(e.href) === cur)) return flatToc;
  if (tocExtras.some((e) => baseHref(e.href) === cur)) return tocExtras;
  return flatToc;
}
// Move one document back/forward (see stepEntry) and open it at its top,
// staying within the current context (chapters, or the extras once you're in
// them). In scrolled-doc flow rendition.prev() lands at the *end* of the
// previous section, so stepping by href instead keeps "previous" and "next"
// symmetric — both start you at the beginning of the target.
export function goChapter(delta) {
  if (!rendition) return;
  const list = navContextFor(currentHref);
  if (!list.length) return;
  const target = stepEntry(list, currentHref, delta);
  if (target) displayChapterTop(target.href);
}
// ‹ / › can't step past the ends of the current context.
function updateSteps() {
  const list = navContextFor(currentHref);
  const hasPrev = !!stepEntry(list, currentHref, -1);
  const hasNext = !!stepEntry(list, currentHref, 1);
  el.btnPrev.disabled = el.rbPrev.disabled = !hasPrev;
  el.btnNext.disabled = el.rbNext.disabled = !hasNext;
}
// Open a chapter at its top (a deliberate jump from the drawer, the chapter
// list, or the arrows), then — if that chapter was left part-read — offer the
// per-chapter resume chip. The book-level "Continue" resume is separate: it
// restores the exact CFI directly, so it never routes through here.
function displayChapterTop(href) {
  if (!rendition || !href) return;
  // Jumping elsewhere while a resume is still settling: stop it, or it would
  // keep pushing the old offset onto the new chapter and hold its saves back.
  if (restoreActive) {
    restoreRun++;
    restoreActive = false;
    releaseChrome();
  }
  const p = rendition.display(baseHref(href));
  Promise.resolve(p).then(() => maybeShowResumeChip(href)).catch(() => {});
}
// Show the per-chapter resume chip if this chapter was left partway (has a saved
// position short of the end) and the reader hasn't dismissed it this session.
function maybeShowResumeChip(href) {
  // The chapter can finish drawing after the reader was left (Back right after
  // a jump): by then there's no reader to offer a resume in.
  if (!rendition || document.getElementById("app").dataset.route !== "reader") return hideResumeChip();
  const key = baseHref(href);
  const st = chapterProgress(currentBook, key);
  if (!st || st.done || !st.cfi || !(st.pct > 0) || st.pct >= CHAPTER_DONE_PCT || resumeDismissed.has(key)) {
    hideResumeChip();
    return;
  }
  hideResumeChip();
  resumeChipHref = key;
  resumeChipTargetPct = st.pct;
  const goBtn = h(
    "button",
    {
      class: "resume-chip__go",
      onclick: () => {
        if (rendition && st.cfi) {
          const shown = rendition.display(st.cfi);
          if (st.scrollTop > 0 && sameLayout(st)) restoreScrollAfter(shown, st.scrollTop);
        }
        hideResumeChip();
      },
    },
    h("span", { class: "resume-chip__label" }, "Resume where you left off"),
    h("span", { class: "resume-chip__pct" }, `· ${st.pct} %`)
  );
  const dismiss = h(
    "button",
    {
      class: "resume-chip__x",
      "aria-label": "Dismiss",
      onclick: () => {
        resumeDismissed.add(key);
        hideResumeChip();
      },
    },
    "×"
  );
  resumeChipEl = h("div", { class: "resume-chip" }, goBtn, dismiss);
  // Inside the reader's own screen, like the rest of the reader: every other
  // route hides that screen (.screen), so the chip can't outlive the reader.
  // (It once sat on #app and followed you back to the library.)
  document.getElementById("viewer-wrap").appendChild(resumeChipEl);
  requestAnimationFrame(() => resumeChipEl && resumeChipEl.classList.add("resume-chip--in"));
}
function hideResumeChip() {
  if (resumeChipEl) resumeChipEl.remove();
  resumeChipEl = null;
  resumeChipHref = null;
  resumeChipTargetPct = null;
}
function updateChapterTitle(href) {
  const label = href ? chapterLabelFor(href) : "";
  if (label === null) return;
  el.chapterTitle.textContent = label;
  el.titleBlock.classList.toggle("has-chapter", label !== "");
  paintSoulSeaButton();
}

// Content hook: paragraphs whose type sizes are conversion noise (see
// paragraphSizing) are set at one size — the reader's body size, or our
// heading style for a title the converter left as a <p>. Classes only, so the
// chapter's elements and text (and with them saved reading spots) are
// untouched. Every size is read before any class is set, so the layout is
// computed once.
function evenOutTypeSizes(contents) {
  const doc = contents?.document;
  const win = doc?.defaultView;
  if (!doc?.body || !win) return;
  const base = parseFloat(win.getComputedStyle(doc.body).fontSize) || 0;
  const paras = [];
  for (const p of doc.body.querySelectorAll("p")) {
    const runs = [];
    const walk = doc.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const host = n.parentElement;
      if (!host || host.closest("sup, sub")) continue;
      runs.push({ size: parseFloat(win.getComputedStyle(host).fontSize) || base, text: n.data });
    }
    paras.push([p, runs]);
  }
  const text = chapterTextSize(paras.map(([, runs]) => runs));
  for (const [p, runs] of paras) {
    const how = paragraphSizing(runs, { text, base });
    if (how) p.classList.add(how === "heading" ? "ream-heading" : "ream-even");
  }
}

// Content hook for the phone's floating bottom bar (readbar.js): pad the
// chapter's end so its last lines clear it, and let a tap on the text show /
// hide it.
function prepareChrome(contents) {
  const doc = contents?.document;
  if (!doc) return;
  applyChromeInsets(doc);
  doc.addEventListener("click", chromeTap);
  doc.addEventListener("click", keepAwake);
  doc.addEventListener("click", () => noteActivity(currentBook?.id));
}
// Crossing between the phone and wide layouts changes that padding.
WIDE.addEventListener("change", () => {
  for (const c of rendition?.getContents?.() || []) applyChromeInsets(c.document);
});

// End-of-chapter navigation, injected into each chapter document. At the end
// of a volume that has a next volume in the library, this becomes the
// "ask me at the boundary" card rather than a silent jump.
function injectChapterNav(contents) {
  const doc = contents.document;
  if (!doc?.body || doc.querySelector(".chapter-end")) return;
  const idx = typeof contents.sectionIndex === "number" ? contents.sectionIndex : -1;

  // Locate this chapter in the readable TOC so we can name/number the *next*
  // one. Content-hook time: currentHref still points at the outgoing chapter,
  // so resolve from this document's own spine section rather than currentHref.
  const offset = currentBook ? volumeChapterOffset(currentBook) : 0;
  const thisHref = book?.spine?.get?.(idx)?.href || null;
  // Stay within one context: on a real chapter the "next" is the next readable
  // chapter (so the last chapter still ends on "End of book"/the volume
  // boundary, never on an extra); on an extra — reached only by opening it
  // yourself — the "next" is the next extra. This keeps the notes hidden from
  // the normal reading flow while still letting you page through them once in.
  // A page that is a readable chapter reads as one even if an extra fragment
  // shares its file, so chapter membership wins.
  const inChapter = !!(thisHref && flatToc.some((e) => baseHref(e.href) === baseHref(thisHref)));
  const curIsExtra = !inChapter && !!(thisHref && tocExtras.some((e) => baseHref(e.href) === baseHref(thisHref)));
  const list = curIsExtra ? tocExtras : flatToc;
  const listIdx = thisHref ? list.findIndex((e) => baseHref(e.href) === baseHref(thisHref)) : -1;
  const curEntry = listIdx >= 0 ? list[listIdx] : null;
  const nextEntry = listIdx >= 0 ? stepEntry(list, thisHref, 1) : null;
  const nextIsExtra = curIsExtra; // within the extras, the next entry is an extra too

  // Chapter numbers apply to readable chapters only; an extra never gets one.
  // Prefer the label's own embedded number (matches the top bar), with a
  // positional fallback counted over readable chapters so it never drifts.
  // Labels as Proofreading names them (an accepted title fix), else as the epub does.
  const labelOf = (e) => proofTitle(currentBook, e?.href, e?.label || "") || "";
  const numFor = (e) => {
    if (!e || isFrontMatter(e.label)) return null;
    const parsed = parseChapterLabel(labelOf(e));
    const ri = flatToc.findIndex((x) => baseHref(x.href) === baseHref(e.href));
    return parsed.num ?? (ri >= 0 ? ri + 1 + offset : null);
  };
  const curNum = numFor(curEntry);
  const nextParsed = nextEntry ? parseChapterLabel(labelOf(nextEntry)) : { num: null, title: "" };
  const nextNum = numFor(nextEntry);
  // The end of the current context — the last readable chapter (→ End of
  // book/volume boundary) or the last extra (→ just its own heading).
  const lastChapter = !nextEntry;

  const inSeries = currentBook?.seriesId && seriesById(currentBook.seriesId);

  const wrap = doc.createElement("div");
  wrap.className = "chapter-end";

  const label = doc.createElement("div");
  label.className = "chapter-end__label";
  const labelText = doc.createElement("span");
  labelText.className = "chapter-end__label-text";
  labelText.textContent = curIsExtra
    ? labelOf(curEntry).trim() || "Notes"
    : lastChapter
    ? (inSeries ? "End of Vol. " + volumeNumber(seriesById(currentBook.seriesId), currentBook) : "End of book")
    : "End of chapter" + (curNum ? " " + curNum : "");
  label.appendChild(labelText);
  wrap.appendChild(label);

  if (lastChapter && inSeries && !curIsExtra) {
    // Volume boundary card — continue into the next volume of the series.
    const next = currentBook ? nextVolume(currentBook) : null;
    const card = doc.createElement("div");
    card.className = "vol-boundary";
    if (next) {
      const p = doc.createElement("div");
      p.className = "vol-boundary__lead";
      p.textContent = "Next up: Vol. " + volumeNumber(seriesById(currentBook.seriesId), next) + (stripVolume(next.title) ? " · " + stripVolume(next.title) : "");
      const cont = doc.createElement("button");
      cont.className = "cn-btn vol-boundary__go";
      cont.textContent = "Continue to Vol. " + volumeNumber(seriesById(currentBook.seriesId), next) + " →";
      cont.addEventListener("click", () => openBook(next.id));
      const back = doc.createElement("button");
      back.className = "cn-btn vol-boundary__back";
      back.textContent = "Back to series";
      back.addEventListener("click", () => openSeries(currentBook.seriesId));
      card.appendChild(p);
      card.appendChild(cont);
      card.appendChild(back);
    } else {
      const p = doc.createElement("div");
      p.className = "vol-boundary__lead";
      p.textContent = "The next volume isn't in your library yet.";
      const add = doc.createElement("button");
      add.className = "cn-btn vol-boundary__go";
      add.textContent = "Add a volume to this series";
      add.addEventListener("click", () => addVolumeToSeries(currentBook.seriesId));
      card.appendChild(p);
      card.appendChild(add);
    }
    wrap.appendChild(card);
  } else if (!lastChapter) {
    // Clean single next card: a quiet kicker over the next entry's number +
    // title, with a chevron. (Previous is intentionally omitted — the top bar
    // already carries back navigation.) When the next entry is an extra (notes,
    // afterword…) it shows under a "Notes & extras" kicker with no number.
    const card = doc.createElement("button");
    card.className = "cn-card";
    const nextRaw = labelOf(nextEntry).trim();
    card.setAttribute(
      "aria-label",
      nextIsExtra
        ? "Next: " + (nextRaw || "extra")
        : "Next chapter" + (nextNum != null ? " " + nextNum : "") + (nextParsed.title ? ", " + nextParsed.title : "")
    );
    card.addEventListener("click", () => displayChapterTop(nextEntry.href));

    // Left column: kicker over the number + title. The chevron is a sibling of
    // this column so the card can centre it across the full card height.
    const body = doc.createElement("div");
    body.className = "cn-card__body";

    const kicker = doc.createElement("div");
    kicker.className = "cn-card__kicker";
    kicker.textContent = nextIsExtra ? "Notes & extras" : "Next chapter";

    const main = doc.createElement("div");
    main.className = "cn-card__main";
    if (!nextIsExtra && nextNum != null) {
      const num = doc.createElement("span");
      num.className = "cn-card__num";
      num.textContent = String(nextNum);
      main.appendChild(num);
    }
    // Use the parsed title so a "Chapter N:" prefix isn't repeated next to the
    // number; fall back to the raw label for bare-title books and for extras
    // (which have no embedded number). A numbered-but-titleless chapter shows
    // just its number.
    const titleText = nextIsExtra ? nextRaw : (nextParsed.title || (nextParsed.num == null ? nextRaw : ""));
    if (titleText) {
      const title = doc.createElement("span");
      title.className = "cn-card__title";
      title.textContent = titleText;
      main.appendChild(title);
    }
    body.appendChild(kicker);
    body.appendChild(main);

    const chev = doc.createElement("span");
    chev.className = "cn-card__chev";
    chev.textContent = "›";

    card.appendChild(body);
    card.appendChild(chev);
    wrap.appendChild(card);
  }
  // else: last chapter of a standalone book — just the "End of book" label.

  doc.body.appendChild(wrap);
}

// Rebuild the end-of-chapter card in every live chapter document. The card is
// injected once (injectChapterNav bails if one already exists), so anything that
// changes what it should say — most notably adding the next volume to the series
// from the volume-boundary card — has to drop the stale card and re-inject, or
// the reader keeps showing "Add a volume" until the whole view is torn down.
export function refreshChapterNav() {
  if (!rendition || document.getElementById("app").dataset.route !== "reader") return;
  const contentsList = rendition.getContents?.() || [];
  for (const contents of contentsList) {
    const existing = contents?.document?.querySelector(".chapter-end");
    if (existing) existing.remove();
    injectChapterNav(contents);
  }
}

// -------------------------------------------------------------------------
// Chapter progress — how far through the current chapter you are, as a CSS
// variable on the top bar (wide screens draw it as a thin line under the bar;
// the phone shows nothing). In scrolled-doc flow the epub.js container holds
// just the current chapter, so its scroll fraction is exactly that. The same
// scroll drives the Ream mark on the menu button (brand.js).
// -------------------------------------------------------------------------
function trackChapterProgress() {
  const c = rendition?.manager?.container;
  if (!c) return;
  if (c !== progressContainer) {
    progressContainer = c;
    c.addEventListener("scroll", paintChapterProgress, { passive: true });
  }
  chromeChapter(c, baseHref(currentHref));
  paintChapterProgress();
}
function paintChapterProgress() {
  const c = progressContainer;
  if (!c) return;
  const max = c.scrollHeight - c.clientHeight;
  const pct = max > 0 ? Math.min(100, Math.max(0, (c.scrollTop / max) * 100)) : 100;
  el.topbar.style.setProperty("--chapter-pct", pct.toFixed(2) + "%");
  scrollReaderMark(c.scrollTop);
  chromeScrolled(c);
  // Every scroll (and every chapter landing) is reading: keep the screen on,
  // and keep the stats clock running.
  keepAwake();
  noteActivity(currentBook?.id);
}

// -------------------------------------------------------------------------
// Keyboard reading (computers). Space / Shift+Space, PageUp / PageDown, ↑ / ↓
// and Home / End scroll the chapter (← / → do nothing: no chapter keys). Bound on the app
// document by main.js; once you click into the text, focus sits inside the
// chapter iframe, so each chapter document forwards its keys here too.
// -------------------------------------------------------------------------
const LINE_STEP = 72;
export function handleReaderKey(e) {
  if (!rendition || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const t = e.target;
  const tag = t?.tagName || "";
  if (t?.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  // Space/Enter on a focused button presses it — leave those alone.
  if (e.key === " " && (tag === "BUTTON" || tag === "A")) return;
  const c = rendition.manager?.container;
  if (!c) return;
  // A PDF zooms from the keyboard too: + / − step, 0 goes back to fitted.
  if (rendition.zoomBy && ["+", "=", "-", "0"].includes(e.key)) {
    e.preventDefault();
    if (e.key === "0") rendition.fitZoom();
    else rendition.zoomBy(e.key === "-" ? 1 / 1.25 : 1.25);
    return;
  }
  const pageStep = Math.max(LINE_STEP, c.clientHeight - 80);
  let top = null;
  if (e.key === " ") top = c.scrollTop + (e.shiftKey ? -pageStep : pageStep);
  else if (e.key === "PageDown") top = c.scrollTop + pageStep;
  else if (e.key === "PageUp") top = c.scrollTop - pageStep;
  else if (e.key === "ArrowDown") top = c.scrollTop + LINE_STEP;
  else if (e.key === "ArrowUp") top = c.scrollTop - LINE_STEP;
  else if (e.key === "Home") top = 0;
  else if (e.key === "End") top = c.scrollHeight;
  stopFollowingEnd();
  if (top == null) return;
  e.preventDefault();
  // Held keys repeat fast — jump, so repeated smooth scrolls don't pile up.
  c.scrollTo({ top, behavior: e.repeat ? "auto" : "smooth" });
  if (e.key === "End") followEnd(c);
}
// A chapter that has just opened still grows for a moment (its frame is
// resized once the text is laid out), so End would stop at the old bottom:
// for a short while, keep going to the bottom as it moves. Any other key, a
// wheel or a touch stops that.
const END_FOLLOW_MS = 1500;
let endFollow = null;
function followEnd(c) {
  let h = c.scrollHeight;
  const until = performance.now() + END_FOLLOW_MS;
  const tick = () => {
    if (c.scrollHeight !== h) {
      h = c.scrollHeight;
      c.scrollTo({ top: h, behavior: "auto" });
    }
    if (performance.now() < until) endFollow.raf = requestAnimationFrame(tick);
    else stopFollowingEnd();
  };
  endFollow = { c, raf: requestAnimationFrame(tick) };
  c.addEventListener("wheel", stopFollowingEnd, { once: true, passive: true });
  c.addEventListener("touchstart", stopFollowingEnd, { once: true, passive: true });
}
function stopFollowingEnd() {
  if (!endFollow) return;
  cancelAnimationFrame(endFollow.raf);
  endFollow.c.removeEventListener("wheel", stopFollowingEnd);
  endFollow.c.removeEventListener("touchstart", stopFollowingEnd);
  endFollow = null;
}
// Content hook: re-dispatch a chapter document's key presses on the app
// document, so the same handlers (reading keys, Escape) apply with focus inside
// the text.
function forwardChapterKeys(contents) {
  const doc = contents?.document;
  if (!doc) return;
  doc.addEventListener("keydown", (e) => {
    const fwd = new KeyboardEvent("keydown", {
      key: e.key,
      code: e.code,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      repeat: e.repeat,
      cancelable: true,
    });
    document.dispatchEvent(fwd);
    if (fwd.defaultPrevented) e.preventDefault();
  });
}

// -------------------------------------------------------------------------
// Drawer. On a phone (and tablet) it slides over the text with a scrim. On a
// desktop (DESK) it docks instead: the menu button toggles it in and out beside the
// text, it stays open while you pick chapters, and the choice is remembered.
// Docking never resizes the epub.js view — wide.css slides the text column
// over by half the sidebar width, so the layout (and your scroll position) is
// untouched.
// -------------------------------------------------------------------------
const isDocked = () => DESK.matches && !!ui.readerSidebar;
// -------------------------------------------------------------------------
// Soul Sea (Shadow Slave only, see soulsea.js): a top-bar button that opens the
// character's inventory as of the reading position.
let soulSeaBtn = null;
function mountSoulSeaButton(lib) {
  if (!soulSeaBtn) {
    soulSeaBtn = h(
      "button",
      { id: "btn-soulsea", class: "icon-btn", "aria-label": "Soul Sea", title: "Soul Sea", onclick: () => openSoulSea(readingPoint()) },
      svg(soulSeaBadge(0))
    );
    el.btnPrev.before(soulSeaBtn);
  }
  soulSeaBtn.hidden = !soulSeaFor(lib);
  paintSoulSeaButton();
}
// The badge shows Sunny's Shadow Cores as of the chapter on screen: redrawn only
// when that count changes.
let soulSeaPainted = null;
function paintSoulSeaButton() {
  if (!soulSeaBtn || soulSeaBtn.hidden) return;
  const badge = soulSeaBadge(readingPoint().num);
  if (badge === soulSeaPainted) return;
  soulSeaPainted = badge;
  soulSeaBtn.replaceChildren(svg(badge));
}
// Where the reader is: the chapter number. The Soul Sea shows what came before it.
function readingPoint() {
  // Until the first chapter has laid out, fall back to the saved position.
  const saved = progressMap[currentBook?.id];
  return { num: parseChapterLabel(chapterLabelFor(currentHref || saved?.href) || saved?.chapterLabel).num ?? 0 };
}

// Proofreading mode controls (see proof.js): a row at the top of the drawer
// that opens the proofreading panel (the on/off switch lives there), and, while
// it's on, a top-bar pill counting this chapter's open suggestions.
// -------------------------------------------------------------------------
const spineHref = (contents) =>
  book?.spine?.get?.(typeof contents?.sectionIndex === "number" ? contents.sectionIndex : -1)?.href || null;

let proofRow = null;
let proofPill = null;
function mountProofControls() {
  if (proofRow) return renderProofControls();
  // One tap target: it opens the panel, where the switches and the file live.
  proofRow = h("button", { class: "proof-row", type: "button", "aria-haspopup": "dialog", onclick: () => openProofMenu() });
  el.drawer.insertBefore(proofRow, el.drawer.querySelector(".drawer-label"));
  proofPill = h("button", {
    class: "proof-pill",
    type: "button",
    title: "Corrections in this chapter",
    onpointerdown: pressPill,
    onmousedown: (e) => e.preventDefault(),
    onpointercancel: () => (armed = null),
    onclick: tapPill,
  });
  el.btnPrev.parentElement.prepend(proofPill);
  onProofChange(renderProofControls);
  titleStamp = proofTitleStamp();
  onProofChange(renameChapters);
  renderProofControls();
}

// An accepted title fix renames its chapter everywhere the reader names it —
// the top bar, the chapter list, the next-chapter card — not only in its
// heading; switching Proofreading off brings the epub's names back.
let titleStamp = "";
function renameChapters() {
  const stamp = proofTitleStamp();
  if (stamp === titleStamp) return;
  titleStamp = stamp;
  if (document.getElementById("app").dataset.route !== "reader") return;
  if (currentHref) updateChapterTitle(currentHref);
  renderToc();
  refreshChapterNav();
}

// What the corrections lists need from the reader: where a suggestion's file
// sits in this book (its chapter name and reading order), and a way to go there.
const proofNav = {
  locate(href) {
    const items = book?.spine?.spineItems || [];
    const it = items.find((s) => s.href === href || href.endsWith("/" + s.href) || s.href.endsWith("/" + href));
    return it ? { href: it.href, index: it.index, label: (chapterLabelFor(it.href) || "").trim() } : null;
  },
  open(href) {
    closeDrawer();
    if (baseHref(currentHref) === baseHref(href)) return Promise.resolve();
    return Promise.resolve(rendition?.display(baseHref(href))).catch(() => {});
  },
  missing: () => toast("That correction doesn't fit this copy's text"),
};

// Correcting a selection: while Proofreading is on and some of a chapter's
// text is selected, the top-bar pill turns into a pen — proof.js then opens the
// sheet to type the fix and keeps it as a correction of its own. Off, a
// selection is just a selection.
let picked = null; // { doc, range }: the selection the pill would correct
let armed = null; // the selection a press on the pill started on (it may clear before the click)
function watchSelection(contents) {
  const doc = contents?.document;
  if (!doc) return;
  doc.addEventListener("selectionchange", () => {
    const sel = doc.getSelection();
    if (sel?.rangeCount && !sel.isCollapsed && sel.toString().trim()) setPicked({ doc, range: sel.getRangeAt(0).cloneRange() });
    else if (picked?.doc === doc) setPicked(null);
  });
}
function setPicked(p) {
  picked = p;
  renderProofControls();
}
const correcting = () => {
  const s = proofState();
  return !!picked && s.enabled && s.hasFile;
};
// The pill acts on what it showed when the press began: a phone can clear the
// selection on the tap itself, just before the click.
function pressPill(e) {
  e.preventDefault(); // keep a chapter selection (and focus) where they are
  armed = correcting() ? picked : null;
}
function tapPill() {
  const p = armed || (correcting() ? picked : null);
  armed = null;
  if (p) correctPicked(p);
  else openCorrections(rendition?.manager?.container, proofNav);
}
function correctPicked(p) {
  setPicked(null);
  if (!p.doc.defaultView) return;
  p.doc.getSelection()?.removeAllRanges();
  const why = correctSelection(p.doc, p.range);
  if (why) toast(why);
}

// Re-draw the chapter(s) on screen after the proofreading source changes.
function remarkChapters() {
  for (const c of rendition?.getContents?.() || []) proofChapter(c, currentBook, spineHref(c));
}
function reopenAtPosition() {
  if (currentBook) renderReader(currentBook);
}

let toastTimer = null;
function toast(text) {
  if (!el.busyToast) return;
  el.busyToastText.textContent = text;
  el.busyToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.busyToast.hidden = true), 3200);
}

function pickPackageFile() {
  // On a computer that can (Chrome / Edge), the browser's own picker.
  if (canPickFiles()) {
    pickAndImport()
      .then((message) => {
        if (!message) return;
        toast(message);
        reopenAtPosition();
      })
      .catch((e) => toast(e.message));
    return;
  }
  const input = h("input", { type: "file", accept: ".json,application/json", hidden: true });
  input.addEventListener("change", async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try {
      toast(await importProofreading(file));
      reopenAtPosition();
    } catch (e) {
      toast(e.message);
    }
  });
  document.body.append(input);
  input.click();
}

// The Proofreading row's menu: Import / Export the proofreading file (every
// suggestion + every decision known here), the same on every device; importing
// merges — per suggestion, the newest decision wins.
async function runExport(opts) {
  try {
    const name = await exportProofreading(opts);
    if (!name) return;
    const via = exportVia();
    toast(
      via === "file"
        ? `Saved over ${name} (the file you last exported to)`
        : via === "download"
          ? `Saved to Downloads as ${name}`
          : "Proofreading exported — import it on your other device"
    );
  } catch (e) {
    toast(e.message);
  }
}

function openProofMenu() {
  const s = proofState();
  // Build the export file now, so tapping Export opens the share sheet at once (iOS).
  if (s.hasFile) prepareExport();
  openProofPanel({
    title: currentBook?.title,
    setEnabled: (on) => {
      setProofEnabled(on);
      if (on) remarkChapters();
    },
    corrections: () => openBookCorrections(rendition?.manager?.container, proofNav),
    importFile: pickPackageFile,
    exportFile: () => runExport(),
    // A remembered file is overwritten in place; this picks another one.
    exportAs: () => runExport({ saveAs: true }),
    remove: async () => {
      const ok = await showConfirmSheet(
        "Remove proofreading?",
        s.toExport
          ? `${s.toExport} decision${s.toExport > 1 ? "s haven't" : " hasn't"} been exported yet and will be lost.`
          : s.ownTotal
            ? `The proofreading file, this device's decisions and ${s.ownTotal === 1 ? "your manual correction are" : `your ${s.ownTotal} manual corrections are`} removed. Your books are not touched.`
            : "The proofreading file and this device's decisions are removed. Your books are not touched.",
        "Remove"
      );
      if (!ok) return;
      await removePackage();
      reopenAtPosition();
    },
  });
}

function renderProofControls() {
  if (!proofRow) return;
  // Proofreading rewrites an epub's text; a PDF's pages have none to rewrite.
  const pdf = currentBook?.format === "pdf";
  proofRow.hidden = pdf;
  if (pdf) {
    proofPill.hidden = true;
    return;
  }
  const s = proofState();
  let status;
  if (!s.hasFile) status = "No proofreading file";
  else if (!s.enabled) status = "Off — original text";
  else
    status = [
      s.bookAccepted ? `${s.bookAccepted.toLocaleString()} accepted` : null,
      s.bookPending ? `${s.bookPending.toLocaleString()} left to review` : s.bookTotal ? "all reviewed" : "Ready",
    ]
      .filter(Boolean)
      .join(" · ");
  proofRow.replaceChildren(
    h("span", { class: "proof-row__icon" + (s.enabled && s.hasFile ? " is-on" : ""), "aria-hidden": "true", html: PROOF_ICON.pen }),
    h(
      "span",
      { class: "proof-row__text" },
      h("span", { class: "proof-row__label" }, "Proofreading"),
      h("span", { class: "proof-row__status" }, status)
    ),
    h("span", { class: "proof-row__chev", "aria-hidden": "true", html: ICON.chevron })
  );
  proofRow.classList.toggle("proof-row--offline", s.enabled && !s.hasFile);
  // ✎ n while some are left to review; ✓ n once the chapter is done, counting
  // the accepted corrections (the list shows them); a plain ✎ when there are none.
  // Between chapters (old one unloaded, next not matched yet) keep the pill as
  // it was, or it flashes the empty "✎" on every chapter change.
  // Text selected: the pill offers to correct it.
  const pick = correcting();
  proofPill.classList.toggle("proof-pill--correct", pick);
  if (pick) {
    // Just the pen: the selection says what it's for.
    proofPill.hidden = false;
    proofPill.innerHTML = PROOF_ICON.pen;
    proofPill.classList.remove("proof-pill--clear", "proof-pill--done");
    proofPill.title = "Correct the selected text";
    proofPill.setAttribute("aria-label", "Correct the selected text");
    return;
  }
  proofPill.removeAttribute("aria-label");
  if (s.enabled && s.hasFile && !s.chapterLoaded && !proofPill.hidden) return;
  const n = s.chapterPending;
  proofPill.hidden = !(s.enabled && s.hasFile);
  const done = s.chapterAccepted;
  proofPill.textContent = n ? `✎ ${n}` : done ? `✓ ${done}` : s.chapterTotal ? "✓" : "✎";
  proofPill.classList.toggle("proof-pill--clear", !n && !done);
  proofPill.classList.toggle("proof-pill--done", !n && !!done);
  proofPill.title = n
    ? `${n} correction${n > 1 ? "s" : ""} to review in this chapter`
    : done
      ? `${done} correction${done > 1 ? "s" : ""} applied in this chapter — see them`
      : s.chapterTotal
        ? "Chapter reviewed — see its corrections"
        : "No corrections in this chapter";
}

// -------------------------------------------------------------------------
// PDF page view (PDFs only): a drawer row to redraw the pages in the reading
// theme's colours instead of as printed — one setting for every PDF, the same
// one as Settings' "Page colours" (ui.pdfPages). Zoom is a pinch on the page
// (Ctrl/⌘ + scroll, or + / − / 0, on a computer).
// -------------------------------------------------------------------------
let pdfRow = null;
function mountPdfControls(lib) {
  if (!pdfRow) {
    pdfRow = h("div", { class: "pdf-row" });
    el.drawer.insertBefore(pdfRow, el.drawer.querySelector(".drawer-label"));
  }
  pdfRow.hidden = lib.format !== "pdf";
  if (!pdfRow.hidden) renderPdfControls();
}
function renderPdfControls() {
  const dark = ui.pdfPages === "dark";
  pdfRow.replaceChildren(
    h(
      "button",
      {
        class: "pdf-row__line",
        type: "button",
        role: "switch",
        "aria-checked": String(dark),
        onclick: () => {
          ui.pdfPages = dark ? "original" : "dark";
          saveUi();
          rendition?.setPageView?.({ colors: pdfColors() });
          restyleReader(); // the end card and the chrome follow the pages
          renderPdfControls();
        },
      },
      h(
        "span",
        { class: "pdf-row__text" },
        h("span", { class: "pdf-row__label" }, "Dark pages"),
        h("span", { class: "pdf-row__status" }, dark ? "Redrawn in the theme's colours" : "Off — pages as printed")
      ),
      h("span", { class: "proof-switch" + (dark ? " proof-switch--on" : ""), "aria-hidden": "true" })
    )
  );
}

function applyDock() {
  document.getElementById("app").classList.toggle("sidebar-docked", !!ui.readerSidebar);
  // The menu button is a toggle only where it docks; elsewhere it just opens.
  if (DESK.matches) el.btnToc.setAttribute("aria-expanded", String(isDocked()));
  else el.btnToc.removeAttribute("aria-expanded");
}
function setDocked(on) {
  ui.readerSidebar = on;
  saveUi();
  applyDock();
  // Opening re-anchors the list on the chapter you're reading.
  if (on) highlightToc(currentHref);
}
// Crossing into the desktop layout with the overlay drawer open hands over to
// the docked sidebar's own state.
DESK.addEventListener("change", () => {
  closeDrawer();
  applyDock();
});
export function toggleDrawer() {
  if (DESK.matches) setDocked(!ui.readerSidebar);
  else openDrawer();
}
export function openDrawer() {
  if (DESK.matches) return setDocked(true);
  el.drawer.classList.add("open");
  el.scrim.hidden = false;
  requestAnimationFrame(() => el.scrim.classList.add("show"));
}
export function closeDrawer() {
  if (!el.drawer.classList.contains("open")) return; // idempotent
  el.drawer.classList.remove("open");
  el.scrim.classList.remove("show");
  const onEnd = () => {
    el.scrim.hidden = true;
    el.scrim.removeEventListener("transitionend", onEnd);
  };
  el.scrim.addEventListener("transitionend", onEnd);
}
