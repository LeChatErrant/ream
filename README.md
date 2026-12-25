# Ream

A minimal EPUB reader that renders like Webnovel's dark night-mode:
Merriweather 18px / 1.8 line-height, `#1f2129` page, `#83848f` text,
ragged-left, no indent, spaced paragraphs. Chapters are read one at a time
with an end-of-chapter "Previous / Next chapter" break.

Everything runs locally in the browser — no book ever leaves your device.

## Features

- Open any `.epub` (button, or drag & drop the file anywhere)
- **PDFs too** — shown as their real pages, as printed (PDF.js, loaded only for
  PDFs). Chapters come from the PDF's bookmarks — or, when it has none worth
  using, from the big titles on its pages (every 10 pages as a last resort) —
  with the same progress, Continue, end-of-chapter card and stats as a book.
  Pinch or double-tap to zoom (Ctrl/⌘ + scroll, double-click or + / − / 0 on a
  computer; kept per book),
  links on the page work, and an opt-in **Dark pages** switch in the drawer
  redraws the pages in the reading theme's colours (`src/pdf.js`, `src/lib/pdf.js`)
- Chapters menu (drawer) — jump to any chapter, current one highlighted
- **Correct as you read** — with Proofreading on (the drawer's row), select a
  word or a few in a chapter and the top bar's proofreading pill turns
  into a pen; tap it, type the fix, and it shows in place of the book's text
  from then on. It's kept as a correction like the proofreading file's: listed
  with the others, undone from there or by tapping it (with *Underline
  accepted* on), exported and backed up with them — the stored book is never
  touched, and turning Proofreading off reads the original
  (`src/proof.js`, `correctSelection`)
- **Reading settings** — the Library header's settings button opens a
  full-screen Settings page in four tabs — **Books**, **PDF**, **General**
  and **Storage** (the last one open is kept for the session). Books and PDF
  each pin a live preview above the list (beside it on a desktop); General
  and Storage are the list alone. One look for every book:
  - **Books** — the preview is the reader's own page (its theme and styles, at
    real size, in a frame like the reader's)
    - **Theme** — Dark (the original), Sepia, Light or Black (OLED); while
      reading, everything around the page follows it — bars, background,
      menu mark, the chapters drawer, every sheet, the proofreading marks
      and panels, and the Soul Sea
    - **Text** — typeface (Noto Serif — the default, Android's own serif —
      Spectral, Merriweather, Literata, Inter, Atkinson Hyperlegible as
      "Legible", all bundled so they look the same on every device and
      offline, or the device's own System face), size (80–170 %), weight (light / regular /
      bold; Light is disabled for faces without a light cut), line spacing
    - **Page** — width (narrow / normal / wide), spaced or indented
      paragraphs, justify, hyphenate, and *keep the book's own formatting*
      (its typeface, alignment, indents and spacing; colours and size still
      apply)
  - **PDF** — the preview is the reader's own PDF renderer drawing a two-page
    sample PDF typeset in code (`src/lib/sample-pdf.js`, so it works offline),
    held at the boundary between its pages
    - **Page colours** — as printed or in the theme's colours (the drawer's
      Dark pages switch is the same setting; the theme followed is the Books
      tab's, shown with a link there)
    - **Trim margins** — on by default (since v0.1.189): hides the pages'
      blank margins so the text fills the width: the printed area is found by drawing pages small, one steady crop
      is worked out for odd and for even pages from a spread of sample pages,
      and a page is only ever widened past it, never cut (`src/lib/pdf-view.js`)
    - **Open at** — fit width, or fit page (the whole page in view); it sets
      the "fitted" size a double tap or the 0 key return to, while a pinch's
      zoom is kept per book as before
    - **Space between pages** — none, small (the original) or large
  - **General** — app-wide: keep the screen awake for 2, 5 or 10 minutes
    after the last scroll or tap, or always; and **Text selection** (on by
    default) — off, a long press on a book's text selects nothing (PDF pages
    are drawn as images, so there is no text to select either way); and
    **Show reading stats** (tagged Beta, off by default) — the Library's
    "This week" strip, the card on each book's page and the stats screens;
    once on, **Stats screen** picks **V1** or **V2** (see Reading stats); and
    **Developer mode** (off by default) — the stats screens then end with
    **Stored data**: the tracker's current state and every row of the
    `stats` store for that screen, by day — its sessions to the minute
    ("Reading session · 21:04 → 21:12 · 8 min"), its fields to the second,
    its time by clock hour, its raw JSON — with a **Copy JSON** button (`src/devstats.js`). Sessions are
    logged (each day's row keeps their start, end and time read) from
    Dec 4, 2026 on; from Dec 25, 2026 also their chapters, words, re-reading
    and what the time not counted was, and when each chapter and book was
    finished. A deleted book's stats keep its title
  - **Storage** — no settings. First the **Backup** card: a shield that says
    where things stand — amber when a backup is due: none yet, a book that
    isn't in any full backup ("“Long Road” isn't in any backup"), 20
    chapters read since the last one, or two weeks with some reading since
    (nothing read or added since: never due); the Library footer then
    reminds you too, saying why — a choice of **Everything** (books, covers
    and all your reading in one `.zip`; the books inside are ordinary
    `.epub` / `.pdf` files) or **Reading only** (progress, stats, series,
    settings, proofreading — no books), each with when it was last made and
    its real size (before any, what it should come to), then a row saying
    **where it goes** — the file picked last time ("Ream backup.zip · the
    file you picked · replaced each time", with *Save elsewhere*; the
    browser tells Ream a file's name, not its folder), the connected cloud,
    or what to pick — and one **Back up now** button (a progress bar while
    the file is made; under it, one line on what just happened). Saving goes through the browser's *Save as* picker where
    there is one (Chrome on a computer or Android — pick Google Drive); the
    file picked is remembered per kind, and the next backup is written over
    it without asking (*Save elsewhere* to pick again; the picker comes
    back by itself if the browser won't let Ream write there any more), the
    share sheet on iPhone / iPad (the button becomes *Save backup*; *Save to
    Files* → iCloud Drive), a download otherwise. **Cloud** (only in a build
    given the services' public client ids, `VITE_GOOGLE_CLIENT_ID` /
    `VITE_DROPBOX_APP_KEY`): its own card, a row per service with its mark —
    connect Google Drive (Google's sign-in window, `drive.file` access: Ream
    sees only its own *Ream backups* folder) or Dropbox (sign in on
    dropbox.com and come back; an app folder, renewed without asking); the
    row then turns green, says *Connected* and whose account, and *Back up
    now* sends a new dated file there — the last 10 of each kind are kept;
    *Save to a file instead* still makes a file. A failed sign-in is said in
    that card, and the button reads *Connecting…* meanwhile
    (`src/cloud.js`, `src/lib/cloud.js`). Then **Restore**: *From a
    backup file*, *From Google Drive / Dropbox* when connected (a list of
    what is there: *Everything* or *Reading only*, when, and how big) — also
    from the empty Library ("New phone? Restore from a backup": a file, or
    Google Drive / Dropbox, connected on the spot), or by importing a backup
    `.zip` like a book. The restore sheet
    says what the file holds and lets you leave parts out: books (one by
    one, under *Choose*), reading progress, reading stats, settings,
    proofreading — what you leave out stays as it is here, and a book left
    out brings back none of its reading. A reading-data backup finds its
    books here by id, file or title + author and says which can't come back
    (`src/restore.js`). **Safety copies** (kept gzipped — the reading data is mostly text, so
    about a tenth of its size; older ones are repacked in the background)
    are folded away behind one row: a
    copy of every record but the book files, taken on the device at the
    first launch of each new version (before its code reads the library) and
    before every restore — *Go back* undoes a bad update or a wrong restore
    (`src/backup.js`, `src/lib/backup.js`, `src/lib/zip.js`). Then what Ream
    takes up: used and free,
    with a bar of the four groups, and *What's stored*: every part measured on
    its own — **Library** (EPUBs, PDFs, covers, book details), **Your
    reading** (progress, reading stats, proofreading, settings & app state,
    safety copies),
    **Ream app** (the offline files in the service worker's cache) and the
    **Browser overhead** (what the browser's estimate holds beyond all that);
    whether the browser has made it safe from clean-up (with a *Protect*
    button to ask when it hasn't); and the five largest books
    (`src/storage.js` reads every store, `src/lib/storage.js` does the sums)

  Each settings tab ends with its own **Reset … to Ream defaults** (General's
  resets every tab), confirmed first; Storage has none.

  The defaults are the original look and behaviour (except trimmed PDF
  margins) and add no CSS at all; a
  saved reading spot only reuses its exact pixel offset in the layout it was
  saved in (a PDF's page-and-fraction spot is the same line trimmed or not)
  (`src/settings.js`, `src/readerprefs.js`, `src/lib/reader-prefs.js`;
  `READER_SETTINGS` turns it all off)
- One chapter per view, with an end-of-chapter Previous/Next block
- Phone reading chrome: a permanent top bar (menu · title · chapter tools) and
  a bottom bar (‹ Previous · ⤒ top · ⤓ end · Next ›, its top edge filling with
  the chapter's progress) that hides as you read and returns on scroll-up, a
  tap, or the chapter's top / end. After a jump, that button offers the way
  back ("↩ 38 %"); a jump never counts as reading.
- Resumes the last book and reading position automatically (IndexedDB)
- **Reading stats** (beta — off until switched on in Settings → General)
  — per book or series (a card on its info page): time
  left and when you'll be done or caught up at your recent pace, time a week
  lately, time read. Overall (the
  Library's "This week" strip): week / month / year totals you can step back
  through and tap bar by bar, each set against your usual (the average of
  your last full weeks or months), the books read in the period and how far
  you got in each, a reading calendar shaded by your own days, and records.
  Time counts between scrolls and taps, from the moment the book is on screen;
  a pause of over 3 minutes counts as one (the screen you were on), and days
  turn at 4 AM. Reading from before stats existed (Aug 24 – Nov 24, 2026) was
  backfilled once from your progress (`src/stats.js`, `src/statsview.js`);
  that time is always marked as estimated: striped in the charts and the
  calendar, "≈" before a total that holds some, and how much of it was.
  **V2** (`src/statsview2.js`, picked in Settings) asks two questions instead:
  how much you read in a given day / week / month / year (‹ › to step back;
  a day is shown hour by hour, and a tapped calendar day opens there), and how
  you usually read — a day's reading on average (with the week and month it
  makes, rounded), how many days you read and how long a reading day runs —
  over a window you pick (4 weeks, 12 weeks, 6 months, a year, all). The
  average counts every calendar day up to yesterday, days not read included;
  windows longer than your history are greyed out until it's long enough. The
  two are kept apart: what you read is never set against your average, and
  there are no records (best week, longest day). It's one page, filtered:
  everything, a series, or one book (volume) — the same sections, ending with
  what it all adds up to (time and words read, pace). Only the header (a
  book's cover and place) and the list of what's inside (the library's books
  and series, a series' volumes) depend on the level; tapping one narrows the
  page to it on the same period, and Back widens it again, as it was left.
  A finished book's average is over the days it was read. No time left,
  finish date or progress curve.
  While the switch is off the screens are hidden but the tracking keeps
  recording, so switching it on shows everything read so far
  (`src/lib/features.js`)
- Installable, fully offline PWA (service worker via `vite-plugin-pwa`)
- Asks the browser to keep the library's storage persistent, and keeps the
  screen awake while you read — released after 5 minutes without a scroll or tap
  (2 / 5 / 10 minutes or always, in Settings)
- Designed for the phone, with a full tablet / desktop layout (see below)
- **Soul Sea** (Shadow Slave only) — Sunny's Memories, Echoes, Shadows, Attributes
  and Aspect as of where you are, in the book's own words (`scripts/soul-sea/`)

### On a computer

The phone design is the reference; wider screens get their own arrangement of
the same pieces (`src/wide.css`, two tiers: ≥ 640 px tablet, ≥ 1024 px desktop):

- **Settings** — two panes: the list on one side, the preview filling the
  other at the reader's full width.
- **Library** — a centred shelf with as many cover columns as fit, the search
  field always in the header (`/` focuses it), and a drop-anywhere import target.
  Right-click is the long-press: on a series it opens its menu, on a book it
  starts multi-select (so does ⌘/Ctrl-click); the selection toolbar floats at
  the bottom.
- **Book / series page** — the cover beside the title and description, then
  volumes + chapters on the left and details on the right.
- **Reader** — the menu button docks the chapter list beside the text (remembered);
  a hairline under the top bar shows progress through the chapter.
  Keys: `Space` / `Shift+Space`, `PageUp` / `PageDown`, `↑` / `↓`, `Home` /
  `End` scroll — also with focus in the text.
- Sheets become centred dialogs, the `⋯` menu a popover, editors a modal.

## Run (development)

```bash
npm install
npm run dev      # http://localhost:5173  (also printed on your LAN IP)
```

Open the LAN URL (e.g. `http://192.168.1.40:5173`) on your phone while on the
same WiFi to read on mobile. Note: the service worker / offline install only
activates over HTTPS (or `localhost`), so LAN dev is online-only — see below
to install it as a real offline app.

## Logo & icons

The mark — five stacked lines, the current one lit — is pure geometry in
`src/lib/ream-mark.js`. It is drawn live in two places (`src/brand.js`): the
Library header, where the stack scrolls with the shelf, and the reader's menu
button (in place of a burger), where it scrolls at half the text's pace (one
line per two lines of text) as you read; `npm run icons` renders the same geometry
into `public/` (`icon.svg`, the PWA PNGs, the maskable icon and
`apple-touch-icon.png`). Re-run it after touching the mark and commit the output.

## Build

```bash
npm run build    # static site + service worker in dist/
npm run preview  # serve the built site locally
```

`dist/` is a plain static bundle: HTML, JS, CSS, the reading fonts, and a
Workbox service worker that precaches the whole app shell.

## Put it on your phone (offline app)

The service worker needs HTTPS, so host the built `dist/` on any free static
host, then "Add to Home Screen". After the first load the app runs with **no
network at all** — your books are opened locally from the phone's Files /
iCloud Drive / Downloads and kept in the browser; nothing is ever uploaded
(unless you connect a cloud for backups — then only the backups go there).

Pick one (run from the project root after `npm run build`):

```bash
# Cloudflare Pages — root domain, ideal for a PWA
npx wrangler pages deploy dist

# Netlify
npx netlify deploy --prod --dir dist

# Surge
npx surge dist
```

GitHub Pages also works (base is `./`, so a project subpath is fine): push the
repo and serve `dist/` from a Pages workflow or the `gh-pages` branch.

On the phone: open the deployed URL in Safari (iOS) or Chrome (Android) →
Share / menu → **Add to Home Screen**. Launch it once online to cache, then
it opens offline forever.

## Layout

The app is plain ES modules (no framework); Vite bundles them into one file, so
the split is purely for readability — there is no runtime cost. Each module owns
one concern:

- `src/main.js` — entry: pulls the modules together, wires the static chrome, boots
- `src/db.js` — IndexedDB primitives
- `src/state.js` — in-memory library data + persistence (single source of truth)
- `src/reading.js` — derived reading state (percentages, ordinals, titles)
- `src/dom.js` — element builder, icons, cover cache, element refs, touch gestures
- `src/sheets.js` — action sheet + confirm / name / suggest prompts
- `src/router.js` — routing + the overlay/Back history stack: history is kept
  exactly as deep as the screen (one entry per level up to the library, one
  per open sheet), so the phone's Back always goes one level up, and an entry
  is only ever added on a tap — Chrome's Back button skips the whole app once
  a page adds history without one
- `src/import.js` — `.epub` parsing, import/grouping, dev-seed
- `src/epub.js` — opens an EPUB so that a broken file fails (with a reason)
  instead of leaving epub.js waiting forever
- `src/library.js` — home screen + multi-select
- `src/info.js` — info page + editors + volume sheet
- `src/chapters.js` — chapters screen + shared chapter-preview component
- `src/reader.js` — reading surface, drawer, resume, chapter-nav injection
- `src/readbar.js` — the phone's auto-hiding bottom bar (chapter steps, top / end)
- `src/settings.js` — the Settings screen (from the Library): its tabs and live previews
- `src/storage.js` — measures what Ream keeps on the device, part by part (Settings → Storage)
- `src/backup.js` — backup files (make, save, restore) and the safety copies
  taken before each update and restore (their own database, `ream-safety`);
  `src/restore.js` — the restore sheet (choosing what comes back);
  `src/cloud.js` — the Google Drive / Dropbox connection (sign-in, tokens)
- `src/readerprefs.js` — the reading settings applied to the reader: theme +
  override CSS per chapter, the reading face loaded once for every chapter,
  chrome colours, layout key, keeping your place
- `src/pwa.js` — install prompt + service-worker update banner
- `src/device.js` — persistent-storage request + reading wake lock
- `src/lib/` — pure, unit-tested helpers (`text`, `chapters`, `format` math,
  `reader-prefs`: the reading settings → CSS, `pdf-view`: a PDF's trim / fit
  maths, `sample-pdf`: the Settings preview's PDF, `backup`: what a backup
  holds and how it is laid back, `zip`: the backup file's ZIP, `cloud`: the
  Drive / Dropbox APIs, `features`:
  the beta switches, `route-chain`: each screen's structural parent and depth)
- `src/style.css` — app chrome (top bar, drawer, landing) — the phone design
- `src/wide.css` — tablet / desktop layer on top of it (min-width queries only)
- `src/reader-theme.css` — the dark reading theme injected into each chapter
  (and every typeface's `@font-face`)
- `public/fonts/` — the reading typefaces as woff2, latin + latin-ext (all OFL):
  Spectral, Merriweather, Literata, Inter, Atkinson Hyperlegible Next
- `scripts/fetch-seed.mjs` — downloads the dev-seed books into `public/seed/`
- `vite.config.js` — Vite + PWA (service worker, manifest) config

## Quality checks

```bash
npm test          # Vitest unit tests over the pure logic in src/lib
npm run test:e2e  # Playwright: the built app in Chromium, phone + desktop sizes
npm run lint      # ESLint (flat config)
npm run format    # Prettier (pure-logic modules, tests, config)
npm run check     # all of the above, as CI runs them
```

The end-to-end suite (`e2e/`) builds the app, serves it with `vite preview`
and drives it like a reader would: importing good and broken files, reading,
chapter navigation, resuming after a reload or a closed tab, series, PDFs,
stats, the reading settings, backups and safety copies, cloud backups
(against stand-ins for Google and Dropbox in `e2e/cloud-fakes.js`), and the
service worker (offline reading, the update banner). It builds into
`dist-e2e/` with test client ids, so they never reach the published `dist/`. The books
it imports are generated on the fly by `e2e/fixtures/make.mjs`. Any error the
page logs fails the test. First run: `npx playwright install chromium`.

The deploy workflow runs all of these before building, so a failing check
blocks the release.

## Dev seeding

For design/QA there is a hidden reset that fills the library with a fixed set
of real, public-domain books (from Project Gutenberg) covering every case the
design needs — with/without cover, started/unstarted, loose volumes, and
shelves. **Long-press the Import tile** (or the empty-state Import button) and
confirm. It is a *reset*: it wipes the current library first, so it never
duplicates. The books live in `public/seed/` (committed, excluded from the PWA
precache); regenerate them with `npm run seed:fetch`.
