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
// "Reading stats" card and the stats route. Kept as ui.stats "on" when
// switched on. Off: the reading-time tracker (src/stats.js) still records
// every session to the `stats` store.
export const statsOn = (v) => v === "on";
