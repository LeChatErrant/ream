// =========================================================================
// Beta features — built, but still being tested, so each is switched on by
// hand in Settings → General and is off until then.
//
// A switch hides a feature's UI only. Whatever data the feature needs keeps
// being collected while it's off, so turning it on shows the full history
// rather than starting from the day it was enabled.
//
// Each is kept with the other UI prefs (state.js `ui`) and stored only when
// it differs from the default, like every other setting.
// =========================================================================

// Reading stats screens: the Library's "This week" strip, the info page's
// "Reading stats" card and the stats route. Kept as ui.stats: "on" for the
// first version of the stats screen, "v2" for the second (organised around
// two questions — how much in a given day / week / month / year, and how much
// on average). Off: the reading-time tracker (src/stats.js) still records
// every session to the `stats` store.
export const statsOn = (v) => v === "on" || v === "v2";
// Which stats screen: 2 for "v2", else 1.
export const statsVersion = (v) => (v === "v2" ? 2 : 1);

// Developer mode: tools for checking what Ream stores, for now the stats
// screens' "Stored data" section (src/devstats.js). Kept as ui.dev "on".
// Not a beta feature — it never becomes a default.
export const devOn = (v) => v === "on";
