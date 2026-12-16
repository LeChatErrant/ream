// =========================================================================
// Routing — library is the root; info, chapters, stats, settings and reader sit
// above it — plus the history entries that make the phone's Back go one level
// up (sheets close before the route changes). This module owns the current
// route, the history entries and the popstate unwind; the screen modules own
// their own rendering.
// =========================================================================
import { bookById, seriesById, ui } from "./state.js";
import { renderReader, closeDrawer, destroyRendition, setCurrentBook, flushReadingPosition } from "./reader.js";
import { renderLibrary, exitSelection, isSelecting } from "./library.js";
import { renderInfo } from "./info.js";
import { renderChapters, teardownChapters } from "./chapters.js";
import { renderStats } from "./statsview.js";
import { statsOn } from "./lib/features.js";
import { renderSettings, refreshBackupNote } from "./settings.js";
import { routeChain, structuralParent } from "./lib/route-chain.js";

function setRouteChrome(route) {
  // Leaving the reader: save the spot on screen first, while the reader is
  // still laid out (hidden, its scroll reads 0). The scroll-driven save is
  // throttled, so a position reached just before tapping out was otherwise lost.
  if (route !== "reader") flushReadingPosition();
  document.getElementById("app").dataset.route = route;
  // The reader titles the page after the book; everywhere else is just Ream.
  if (route !== "reader") document.title = "Ream";
  if (route !== "reader") {
    closeDrawer();
    destroyRendition();
  }
  if (route !== "library" && isSelecting()) exitSelection();
  if (route !== "chapters") teardownChapters();
}

export function renderCurrentRoute() {
  const route = document.getElementById("app").dataset.route;
  if (route === "info" && currentInfo) renderInfo(currentInfo.kind, currentInfo.id, { keepScroll: true });
  else if (route === "chapters") return; // the chapters screen manages its own updates
  else {
    renderLibrary();
    refreshBackupNote();
  }
}

export let currentInfo = null; // { kind: "book" | "series", id } when on the info route
// On a series info page, which volume's chapters the bottom list shows. Tapping a
// volume row selects it; navigating to a series resets it so it defaults to the
// reading volume. Null → default (the reading volume / first).
export let selectedVolumeId = null;
export const setSelectedVolumeId = (id) => { selectedVolumeId = id; };

// -------------------------------------------------------------------------
// History and Back.
//
// The browser's history is kept as deep as the screen is: one entry per level
// of the route's structural chain (library 0, a book's page 1, its reader 2…,
// src/lib/route-chain.js) plus one per open sheet. The phone's Back then always
// has an entry to consume, and it lands one visible level up: the top sheet
// closes, or the screen goes to its structural parent (whatever the path in).
//
// The one rule that matters: never push an entry without a fresh user gesture.
// Chrome's history-manipulation intervention marks *every* entry of a page as
// skippable as soon as it adds one without a user activation — and a Back or
// Forward cancels the activation it had. Its Back button then skips the whole
// app at once: what used to happen after reader → Back (the series page was
// pushed from inside the popstate) → Back, which closed the app. So:
//
// - Back (popstate) only ever re-renders and replaces the entry it landed on.
// - A screen or sheet that needs a deeper entry pushes it only while the page
//   holds an activation since the last traversal (`canPush`, mirroring
//   Chrome's rule). Otherwise the level is owed, and the entries are laid at
//   the next tap (`noteActivation`).
// - Going up (an in-app ‹, the drawer's Home) steps back through history
//   instead of pushing the parent on top.
// - A sheet closed in-app leaves its entry as a spare for a moment: whatever
//   follows from the same tap (the next sheet, the screen a menu item opens)
//   takes it over by replacing it; unclaimed, it is stepped back off.
// -------------------------------------------------------------------------
const lookups = { bookById, seriesById };
const LINGER_MS = 600; // how long a closed sheet's entry waits to be taken over
const LANDING_MS = 1500; // a traversal that never lands is given up on

let activeState = { route: "library" };
let routeDepth = 0; // levels of activeState's chain above the library
const overlayStack = []; // DOM-hide fns of the open sheets, innermost last
let inFlight = null; // { to, timer } while one of our own traversals is landing
let lingerUntil = 0;
let lingerTimer = 0;
let canPush = false; // a user activation since the last traversal (or load)
let atDepth = 0; // the entry we were last settled on — where a Back is counted from

const depthOf = (state) => routeChain(state, lookups).length - 1;
const wantDepth = () => routeDepth + overlayStack.length;
const entryDepth = () => history.state?._d ?? 0;
export const overlayOpen = () => overlayStack.length > 0;
/** Where Back goes from the current screen (the in-app ‹ and the phone's Back alike). */
export const backTarget = () => structuralParent(activeState, lookups) || { route: "library" };

function normalize(state) {
  const s = state && state.route ? state : { route: "library" };
  const ok =
    ((s.route === "reader" || s.route === "info" || s.route === "chapters") && s.id) ||
    (s.route === "stats" && statsOn(ui.stats)) ||
    s.route === "settings";
  if (!ok) return { route: "library" };
  // eslint-disable-next-line no-unused-vars -- history bookkeeping, not route data
  const { _d, _overlay, _spare, ...clean } = s;
  return clean;
}

// The state recorded in the entry at `level` of the current stack.
function levelState(level) {
  if (level <= routeDepth) return routeChain(activeState, lookups)[level];
  if (level <= wantDepth()) return { ...activeState, _overlay: level - routeDepth };
  return { ...activeState, _spare: true };
}

function traverse(to) {
  const from = entryDepth();
  if (to === from) return;
  clearTimeout(inFlight?.timer);
  inFlight = {
    to,
    // A traversal that never lands (it shouldn't) mustn't freeze history.
    timer: setTimeout(() => {
      inFlight = null;
      sync();
    }, LANDING_MS),
  };
  history.go(to - from);
}

// Bring history in line with the screen and its sheets: replace the entry
// we're on, push the missing levels (only with an activation), or step back
// off spare ones (after the linger, so a follow-up can take them over).
function sync() {
  if (inFlight) return; // runs again once it lands
  const have = entryDepth();
  const want = wantDepth();
  clearTimeout(lingerTimer);
  if (have < want && canPush) {
    history.replaceState({ ...levelState(have), _d: have }, "");
    for (let d = have + 1; d <= want; d++) history.pushState({ ...levelState(d), _d: d }, "");
  } else if (have > want) {
    const wait = lingerUntil - performance.now();
    history.replaceState({ ...levelState(have), _d: have }, "");
    if (wait > 0) lingerTimer = setTimeout(sync, wait);
    else traverse(want);
  } else {
    // Level, or owed levels without an activation: the entry we're on shows
    // the top of the stack until the next tap lays the rest
    // (noteActivation).
    history.replaceState({ ...levelState(want), _d: have }, "");
  }
  atDepth = entryDepth();
}

// Chrome counts these as user activations (HTML's activation-triggering
// events): from here until the next traversal, entries may be pushed.
function noteActivation(e) {
  if (!e.isTrusted) return;
  if (e.type === "keydown" && e.key === "Escape") return;
  if (e.type === "pointerdown" && e.pointerType !== "mouse") return;
  if (e.type === "pointerup" && e.pointerType === "mouse") return;
  canPush = true;
  // Owed levels (a screen or sheet raised without an activation) are laid now.
  if (!inFlight && entryDepth() < wantDepth()) sync();
}
/** Watch a document for user activations (the app's, and each chapter's iframe). */
export function watchActivation(doc) {
  for (const type of ["keydown", "mousedown", "pointerdown", "pointerup", "touchend"])
    doc.addEventListener(type, noteActivation, { capture: true, passive: true });
}

// Show a state's screen. `fromHistory`: reached by Back/Forward rather than a
// call — the reader then opens its book itself (openBook does it otherwise).
function show(s, fromHistory = false) {
  currentInfo = s.route === "info" ? { kind: s.kind || "series", id: s.id } : null;
  if (s.route === "info") selectedVolumeId = null;
  setRouteChrome(s.route);
  if (s.route === "reader") {
    if (!fromHistory) return;
    const lib = bookById(s.id);
    if (!lib) return go({ route: "library" });
    setCurrentBook(lib);
    renderReader(lib);
  } else if (s.route === "info") renderInfo(currentInfo.kind, currentInfo.id);
  else if (s.route === "chapters") renderChapters(s.kind || "book", s.id, s.volId);
  else if (s.route === "stats") renderStats(s.kind || "all", s.id, { restore: s.restore, from: s.from });
  else if (s.route === "settings") renderSettings();
  else {
    renderLibrary();
    refreshBackupNote();
  }
}

function closeAllOverlays() {
  while (overlayStack.length) overlayStack.pop()();
}

/** Navigate to a screen. Going deeper adds entries; going up steps back to them. */
export function go(state) {
  closeAllOverlays();
  activeState = normalize(state);
  routeDepth = depthOf(activeState);
  lingerUntil = 0;
  sync();
  show(activeState);
}
export function openInfo(kind, id) {
  go({ route: "info", kind, id });
}
// Kept for callers that jump straight back to a series (e.g. the volume
// boundary card).
export function openSeries(id) {
  openInfo("series", id);
}

/** At launch: the library, on the bottom entry (a reload steps back down to it). */
export function startRouter() {
  watchActivation(document);
  activeState = { route: "library" };
  routeDepth = 0;
  lingerUntil = 0;
  sync();
  show(activeState);
}

// -------------------------------------------------------------------------
// Overlays vs. Back. Sheets and the editor are dismissable layers that sit on
// top of a route (a volume sheet, the ⋯ action sheet, a confirm/name prompt,
// the details editor). The phone's Back closes the *topmost* layer before it
// ever changes route: each layer, when shown, gets an entry of its own and
// registers a DOM-hide fn on `overlayStack`.
export function armOverlay(hide) {
  overlayStack.push(hide);
  sync();
}
// Close the top overlay (from a button, the scrim, Escape, or a chained
// action). `after` runs once the layer is torn down — open the next screen or
// sheet there: it takes over the closed layer's entry.
export function closeOverlay(after = null) {
  if (!overlayStack.length) {
    if (after) after();
    return;
  }
  overlayStack.pop()();
  lingerUntil = performance.now() + LINGER_MS;
  if (after) after();
  sync();
}

window.addEventListener("popstate", (e) => {
  const to = e.state?._d ?? 0;
  if (inFlight && to === inFlight.to) {
    // One of ours landed: the screen is already right; settle the entry.
    clearTimeout(inFlight.timer);
    inFlight = null;
    canPush = false;
    sync();
    return;
  }
  // The phone's Back (or the browser's Back / Forward).
  const from = atDepth;
  atDepth = to;
  clearTimeout(inFlight?.timer);
  inFlight = null;
  canPush = false;
  lingerUntil = 0; // whatever a closed sheet was waiting for, the user moved on
  if (to > from) {
    // Forward onto a screen we left (desktop): show it if the entry fits.
    const s = normalize(e.state);
    if (!e.state?._overlay && !e.state?._spare && e.state?.route && depthOf(s) === to) {
      closeAllOverlays();
      activeState = s;
      routeDepth = to;
      show(s, true);
    }
    sync(); // a sheet's or spare entry can't come back: stepped off again
    return;
  }
  // Back: one visible level per entry consumed — the top sheet, else up the
  // screen's chain. A spare entry is invisible, so Back over one still goes a
  // visible level up (and the spares left are stepped off by sync).
  let steps = Math.max(1, from - to);
  while (steps > 0 && overlayStack.length) {
    overlayStack.pop()();
    steps--;
  }
  if (steps > 0) {
    const chain = routeChain(activeState, lookups);
    const level = chain.length - 1 - steps;
    if (level < 0) {
      // Back from the library over a spare entry: leave, as the root's Back does.
      activeState = { route: "library" };
      routeDepth = 0;
      show(activeState);
      history.go(-(to + 1));
      // Nothing before the app (an installed app's first entry): still here,
      // so step off the spares — the next Back then closes the app.
      lingerTimer = setTimeout(sync, 300);
      return;
    }
    activeState = chain[level];
    routeDepth = level;
    show(activeState, true);
  }
  sync();
});
