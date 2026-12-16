// Where each screen sits in the app: its *structural* parent (where Back goes,
// whatever the path in) and so its depth — the library is 0, a book's page 1,
// its reader 2. The router keeps exactly that many history entries under each
// screen (plus one per open sheet), so the phone's Back always has an entry to
// consume and never needs one pushed for it (see src/router.js).
//
// Pure: the book/series lookups are passed in.

const LIBRARY = { route: "library" };

function bookInfoParent(bookId, { bookById, seriesById }) {
  const b = bookById(bookId);
  if (b?.seriesId && seriesById(b.seriesId)) return { route: "info", kind: "series", id: b.seriesId };
  return { route: "info", kind: "book", id: bookId };
}

/**
 * The screen Back lands on from `state`, or null for the library (the root).
 * reader → the book's info page (its series page for a volume), chapters → the
 * same info page, a book's stats → its info page (or, narrowed from a wider
 * stats page — everything, its series — back to that, as it was left), the
 * overall stats, settings and info → the library.
 */
export function structuralParent(state, lookups) {
  if (!state || !state.route || state.route === "library") return null;
  if (state.route === "reader" && state.id) return bookInfoParent(state.id, lookups);
  if (state.route === "chapters" && state.id)
    return state.kind === "series"
      ? { route: "info", kind: "series", id: state.id }
      : bookInfoParent(state.id, lookups);
  if (state.route === "stats") {
    if (state.kind !== "book" && state.kind !== "series") return LIBRARY;
    // Narrowed from a wider stats page (statsview.js narrowTo): back to it, as left.
    const from = state.from === "all" ? [{ kind: "all" }] : state.from || [];
    if (from.length) {
      const up = from[from.length - 1];
      return { route: "stats", kind: up.kind, id: up.id, from: from.slice(0, -1), restore: true };
    }
    return { route: "info", kind: state.kind, id: state.id };
  }
  return LIBRARY; // info, settings, anything else
}

/** [library, …, state]: the screens Back walks through from `state` to the root. */
export function routeChain(state, lookups) {
  const chain = [];
  // Bounded: a stats page's `from` trail is the only thing that can grow.
  for (let s = state; s && chain.length < 32; s = structuralParent(s, lookups)) chain.unshift(s);
  if (chain[0]?.route !== "library") chain.unshift(LIBRARY);
  return chain;
}
