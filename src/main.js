// =========================================================================
// Ream — a private, offline, on-device library for long web novels. Entry module: it
// pulls the app's modules together, wires the static chrome (top bar, drawer,
// select bar, install/update controls, file input, keyboard + drag-and-drop),
// and boots.
//
// The phone layout is the reference design (style.css). Wider screens layer
// wide.css on top — tablet (≥ 640 px) and desktop (≥ 1024 px) tiers, mirrored
// in JS by dom.js's WIDE / DESK media queries.
//
// The library (home) is the app's root: a cover shelf of books and series,
// with `.epub` import. Tapping a cover pushes the info page; tapping a series
// tile pushes the series screen. Nothing ever leaves the device — books,
// covers, chapter lists and reading positions all live in IndexedDB.
//
// Module map:
//   lib/*        pure, unit-tested helpers (text, chapters, format math)
//   db           IndexedDB primitives
//   state        in-memory library data + persistence
//   reading      derived reading state (percentages, ordinals, titles)
//   dom          element builder, icons, cover cache, refs, gestures
//   sheets       action sheet + confirm/name/suggest prompts
//   router       routing + the overlay/Back history stack
//   import       .epub parsing, import/grouping, dev-seed
//   library      home screen + multi-select
//   brand        the live Ream mark: Library header + reader menu button
//   info         info page + editors + volume sheet
//   chapters     chapters screen + shared chapter-preview component
//   reader       reading surface, drawer, resume, chapter-nav injection
//   readerprefs  the reading settings, applied to the reader (theme, chrome)
//   settings     the Settings screen (from the Library), with a live preview
//   pwa          install prompt + service-worker update banner
//   device       persistent-storage request + reading wake lock
// =========================================================================
import "./style.css";
// Tablet / desktop layer — every rule in it sits behind a min-width query, so
// the phone layout above is untouched.
import "./wide.css";
import { el, collectRefs, WIDE } from "./dom.js";
import { books, loadState, putProgress } from "./state.js";
import { kvGet, kvDelete } from "./db.js";
import { go, closeOverlay, overlayOpen, renderCurrentRoute, startRouter } from "./router.js";
import {
  renderLibrary, setLibFilter, exitSelection, isSelecting, confirmGrouping, confirmDeleteSelection, selectAll, openSelectionMenu,
} from "./library.js";
import { toggleDrawer, closeDrawer, goChapter, flushReadingPosition, resumeReading, handleReaderKey } from "./reader.js";
import { mountReadbar } from "./readbar.js";
import { importFiles, pickFiles, createBook, forgetPendingPick } from "./import.js";
import { mountBrandMarks } from "./brand.js";
import { ensurePersistentStorage, keepAwake } from "./device.js";
import { snapshotOnUpdate } from "./backup.js";
import { mountSettingsButton, cloudSignedIn } from "./settings.js";
import { finishCloudSignIn } from "./cloud.js";
import { preloadReaderFace } from "./readerprefs.js";
import { loadStats, endSession } from "./stats.js";
import { refreshStats } from "./statsview.js";
import {
  APP_VERSION, refreshInstallNote, handleInstallClick, checkForUpdatesManually,
  applyUpdate, hideUpdateBanner,
} from "./pwa.js";

function wireEvents() {
  el.libImport.addEventListener("click", pickFiles);
  mountSettingsButton();
  el.libSearch.addEventListener("click", () => {
    const showing = !el.libSearchRow.hidden;
    el.libSearchRow.hidden = showing;
    if (!showing) el.libSearchInput.focus();
    else {
      setLibFilter("");
      el.libSearchInput.value = "";
      renderLibrary();
    }
  });
  el.libSearchInput.addEventListener("input", () => {
    setLibFilter(el.libSearchInput.value.trim());
    renderLibrary();
  });
  WIDE.addEventListener("change", placeLibSearch);
  placeLibSearch();

  el.btnToc.addEventListener("click", toggleDrawer);
  // Close on a tap outside the drawer. A synthetic `click` on the scrim is
  // unreliable on Android when it overlays the epub iframe (the tap can be
  // swallowed), so dismiss on `pointerdown`, with `click` kept for mouse.
  el.scrim.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    closeDrawer();
  });
  el.scrim.addEventListener("click", closeDrawer);
  el.drawerHome.addEventListener("click", () => {
    closeDrawer();
    go({ route: "library" });
  });
  el.btnPrev.addEventListener("click", () => goChapter(-1));
  el.btnNext.addEventListener("click", () => goChapter(1));
  mountReadbar({ onStep: goChapter });

  el.selectCancel.addEventListener("click", exitSelection);
  el.selectGroup.addEventListener("click", confirmGrouping);
  el.selectDelete.addEventListener("click", confirmDeleteSelection);
  el.selectAll.addEventListener("click", selectAll);
  el.selectMore.addEventListener("click", openSelectionMenu);

  el.volumeScrim.addEventListener("click", () => closeOverlay());
  el.actionScrim.addEventListener("click", () => closeOverlay());
  // Wide screens show the editor as a dialog over a dimmed page (#editor is
  // the dim); a click on the dim, outside the panel, dismisses it.
  el.editor.addEventListener("click", (e) => {
    if (e.target === el.editor && WIDE.matches) closeOverlay();
  });

  el.installNote.addEventListener("click", handleInstallClick);
  el.installScrim.addEventListener("click", () => closeOverlay());
  el.installSheetClose.addEventListener("click", () => closeOverlay());

  if (el.appVersion) el.appVersion.textContent = APP_VERSION;
  el.checkUpdate?.addEventListener("click", checkForUpdatesManually);
  el.updateReload?.addEventListener("click", applyUpdate);
  el.updateDismiss?.addEventListener("click", hideUpdateBanner);

  el.fileInput.addEventListener("change", (e) => {
    importFiles(e.target.files);
    e.target.value = "";
  });
  el.fileInput.addEventListener("cancel", forgetPendingPick);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      // Any open overlay (sheet or editor) unwinds through the same path Back uses.
      if (overlayOpen()) return closeOverlay();
      if (isSelecting()) return exitSelection();
      if (el.drawer.classList.contains("open")) return closeDrawer();
    }
    // "/" jumps to the library search (always on screen on wide layouts).
    if (e.key === "/" && WIDE.matches && !overlayOpen() && document.getElementById("app").dataset.route === "library") {
      const tag = e.target?.tagName || "";
      if (tag !== "INPUT" && tag !== "TEXTAREA") {
        e.preventDefault();
        el.libSearchInput.focus();
        el.libSearchInput.select();
      }
      return;
    }
    if (overlayOpen()) return; // reading keys are for the text, not a sheet or panel above it
    handleReaderKey(e);
  });

  // Drag & drop an .epub anywhere (desktop convenience).
  const app = document.getElementById("app");
  ["dragenter", "dragover"].forEach((t) =>
    app.addEventListener(t, (e) => {
      e.preventDefault();
      app.classList.add("drag");
    })
  );
  ["dragleave", "drop"].forEach((t) =>
    app.addEventListener(t, (e) => {
      e.preventDefault();
      if (t === "dragleave" && e.relatedTarget) return;
      app.classList.remove("drag");
    })
  );
  app.addEventListener("drop", (e) => {
    if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
  });

  // Save the reading position the moment the app is backgrounded — phone lock,
  // app-switch, or tab close. Covers the gap left by the throttled scroll save.
  // The stats session ends there too (credited up to the last screen), and
  // starts again the moment you're back.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      // Back after a while: the Library's "This week" strip and the stats
      // screens may be showing yesterday.
      repaintStats();
      // Back to the book: the browser let the wake lock go while hidden.
      keepAwake();
      resumeReading();
      return;
    }
    flushReadingPosition();
    endSession("out");
  });
  window.addEventListener("pagehide", () => {
    flushReadingPosition();
    endSession("out");
  });
}

// The library search: on a phone, a row under the header that the search button
// toggles; on wide screens, a field that always sits in the header. It is the
// same input moving between the two spots, so its text and filter carry over —
// coming back down to the phone layout with a query typed keeps the row open.
function placeLibSearch() {
  const row = el.libSearchRow;
  const actions = el.libSearch.parentElement;
  if (WIDE.matches) {
    actions.before(row);
  } else {
    actions.parentElement.after(row);
    row.hidden = !el.libSearchInput.value;
  }
}

// One-time migration from the single-book app: fold the previously-open book
// (and its saved position) into the new library.
async function migrateLegacy() {
  if (books.length) return;
  const last = await kvGet("lastBook").catch(() => null);
  if (!last?.buffer) return;
  try {
    const buffer = last.buffer instanceof ArrayBuffer ? last.buffer : await last.buffer.arrayBuffer?.();
    if (!buffer) return;
    const b = await createBook(buffer, last.name || "book.epub");
    const cfi = await kvGet("pos:" + last.name).catch(() => null);
    if (cfi) await putProgress({ bookId: b.id, cfi, chapterIndex: 0, chapterLabel: "", finished: false, updatedAt: Date.now() });
  } catch (err) {
    console.warn("Legacy migration failed:", err);
  }
  await kvDelete("lastBook").catch(() => {});
}

(async function start() {
  collectRefs();
  mountBrandMarks();
  wireEvents();
  // A safety copy of the library as the last version left it, before this
  // version's code reads (and migrates) anything — src/backup.js.
  await snapshotOnUpdate();
  try {
    await loadState();
    await migrateLegacy();
    await loadStats();
  } catch (err) {
    console.warn("State load failed:", err);
  }
  startRouter();
  // Back from dropbox.com with a sign-in to finish (src/cloud.js).
  finishCloudSignIn().then((r) => r && cloudSignedIn(r));
  refreshInstallNote();
  ensurePersistentStorage();
  // Load the reading face while the library is up, so the first chapter
  // opened already has it (readerprefs.js).
  (window.requestIdleCallback || setTimeout)(preloadReaderFace);
})();

function repaintStats() {
  const route = document.getElementById("app").dataset.route;
  if (route === "stats") refreshStats();
  else if (route === "library" || route === "info") renderCurrentRoute();
}
