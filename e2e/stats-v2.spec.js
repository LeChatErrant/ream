// The second version of the stats screen (src/statsview2.js), picked in
// Settings → General: how much in a given day / week / month / year, and how
// you usually read over a window, kept apart — fed by 40 days of seeded reading.
import {
  test,
  expect,
  openApp,
  importBook,
  importBooks,
  longPress,
  tile,
  tiles,
  startReading,
  leaveReader,
  chapterTitle,
  scrollChapter,
} from "./helpers.js";

// 30 min a day for the 40 days before today, 10 min today, as the tracker
// stores them (src/stats.js): one row per book per reading day (4 AM turn).
// With `estimated`, the days from that many days back are backfilled rows
// instead (`bf: 1`, no hours, no sittings), as the one-off backfill made them.
async function seedReading(page, estimated = Infinity) {
  await page.evaluate(
    (estimated) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("webnovel-reader");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction("books").objectStore("books").getAll();
          get.onsuccess = () => {
            const bookId = get.result[0].id;
            const pad = (n) => String(n).padStart(2, "0");
            const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
            const today = new Date(Date.now() - 4 * 3600000);
            const tx = db.transaction("stats", "readwrite");
            for (let i = 0; i <= 40; i++) {
              const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
              const ms = (i ? 30 : 10) * 60000;
              const hours = new Array(24).fill(0);
              hours[21] = ms;
              const day = key(d);
              const row = {
                id: `${day}|${bookId}`,
                day,
                bookId,
                ms,
                paceMs: ms,
                words: 0,
                chapters: 1,
                sessions: 1,
                best: ms,
                hours,
              };
              if (i >= estimated)
                Object.assign(row, { bf: 1, paceMs: 0, sessions: 0, best: 0, hours: undefined });
              tx.objectStore("stats").put(row);
            }
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        };
      }),
    Number.isFinite(estimated) ? estimated : 1e9
  );
}

// The stats version kept with the other settings (kv "ui").
const storedStats = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open("webnovel-reader");
        req.onsuccess = () => {
          const get = req.result.transaction("kv").objectStore("kv").get("ui");
          get.onsuccess = () => {
            req.result.close();
            resolve(get.result?.stats);
          };
        };
      })
  );

test("stats v2: a day, a week… and the average over a window", async ({ page }) => {
  await openApp(page);
  await importBook(page, "long.epub", "Long Road");
  await startReading(page, "Long Road"); // started: the book's page gets its stats card
  await leaveReader(page);
  await seedReading(page);

  // Switched on, then V2 picked: kept with the other settings.
  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("switch", { name: /Show reading stats/ }).click();
  const v2 = page.getByRole("radio", { name: "Version 2" });
  await expect(page.getByRole("radio", { name: "Version 1" })).toHaveAttribute("aria-checked", "true");
  await v2.click();
  await expect(v2).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => storedStats(page)).toBe("v2");
  await page.reload();
  await expect(page.locator("#lib-body .st-strip")).toBeVisible();
  await page.locator("#lib-body .st-strip").click();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "stats");
  const screen = page.locator("#stats-screen");

  // 1. This week to begin with — set against nothing: no average line, no "more / less".
  const hero = screen.locator(".st-hero");
  await expect(screen.locator(".st-hero__k")).toHaveText("This week");
  await expect(screen.locator(".st-books")).toContainText("Long Road");
  await expect(screen.locator(".st-bars__line, .st-chart__note, .st-hero__cmp")).toHaveCount(0);

  // Day: today, then yesterday with ‹.
  await screen.getByRole("tab", { name: "Day" }).click();
  await expect(screen.locator(".st-hero__k")).toHaveText("Today");
  await expect(screen.locator(".st-hero__v")).toHaveText("10 min");
  await screen.getByRole("button", { name: "Previous day" }).click();
  await expect(screen.locator(".st-hero__k")).toHaveText("Yesterday");
  await expect(screen.locator(".st-hero__v")).toHaveText("30 min");
  await expect(hero).not.toContainText("average");

  // 2. On average: 40 days of history, so 12 weeks and up aren't there yet
  // and the whole history stands in for them.
  const avg = screen.locator(".st-avgpanel");
  const over = avg.getByRole("button", { name: "Average over the since you started" });
  await expect(over).toHaveText("Since you started");
  await expect(avg.locator(".st-avg__v")).toHaveText("30 min a day");
  await expect(avg.locator(".st-avg__sub")).toHaveText("About 3 h 30 a week · 15 h a month");
  await expect(avg).toContainText("Days you read40 of 40 · about 7 a week");
  await expect(avg).not.toContainText("On those days"); // every day read: the same figure

  // The app's own picker, listing only the windows there's history for;
  // another window redraws the average alone — the period above is untouched.
  const before = await hero.innerHTML();
  await over.click();
  const sheet = page.locator("#action-sheet");
  await expect(sheet.locator(".action-title")).toHaveText("Average over");
  await expect(sheet.locator(".action-item:not(.action-item--cancel)")).toHaveText([
    "Last 4 weeks",
    "Since you started",
  ]);
  await sheet.getByRole("button", { name: "Last 4 weeks" }).click();
  await expect(sheet).toBeHidden();
  await expect(avg.getByRole("button", { name: "Average over the last 4 weeks" })).toHaveText("Last 4 weeks");
  await expect(avg).toContainText("28 of 28");
  expect(await hero.innerHTML()).toBe(before);
  await expect(screen.getByRole("tab", { name: "Day" })).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__k")).toHaveText("Yesterday");

  // No records either: pace and when you read, but no bests.
  await expect(screen).not.toContainText(/Longest|Best week|Best month/);
  // What it all adds up to, as on a book's page: time read ever, and the pace.
  const overallInAll = screen.locator(".st-section", { hasText: "In all" });
  await expect(overallInAll).toContainText("Time read20 h 10");
  await expect(overallInAll).toContainText("Pace");

  // A day tapped on the heatmap opens in the Day tab.
  await screen.locator(".st-cal__day.l1, .st-cal__day.l2, .st-cal__day.l3, .st-cal__day.l4").first().click();
  await expect(screen.getByRole("tab", { name: "Day" })).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__v")).toHaveText("30 min");

  // A book in the period's list opens its own page; Back (the app's ‹ or the
  // phone's) returns to the overall screen as it was left: same tab, same day.
  const backHere = async () => {
    await expect(page.locator("#app")).toHaveAttribute("data-route", "stats");
    await expect(screen.locator(".st-bar__title")).toHaveText("Reading");
    await expect(screen.getByRole("tab", { name: "Day" })).toHaveAttribute("aria-selected", "true");
    await expect(screen.locator(".st-hero__v")).toHaveText("30 min");
  };
  await screen.locator(".st-bookrow", { hasText: "Long Road" }).click();
  await expect(screen.locator(".st-book__title")).toHaveText("Long Road");
  await screen.getByRole("button", { name: "Back" }).click();
  await backHere();
  await screen.locator(".st-bookrow", { hasText: "Long Road" }).click();
  await expect(screen.locator(".st-book__title")).toHaveText("Long Road");
  await page.goBack();
  await backHere();

  // The book's info page card says what was read this week — never what's left.
  await page.goBack();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
  await tile(page, "Long Road").locator(".tile__cover").click();
  const card = page.locator("#info-screen [aria-label='Reading stats']");
  await expect(card.locator(".st-strip__ref")).toHaveText(/^\d.* this week$/);

  // The book's own screen is the same page, on the book alone: tabs, the
  // total, the average, its days — and nothing that looks ahead. Back from
  // it, opened from the info page, goes back there.
  await card.click();
  await expect(screen.getByRole("tab", { name: "Week" })).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__k")).toHaveText("This week");
  await expect(screen.locator(".st-avgpanel .st-avg__v")).toHaveText("30 min a day");
  await expect(screen.locator(".st-cal")).toBeVisible();
  const inAll = screen.locator(".st-section", { hasText: "In all" });
  await expect(inAll).toContainText("Time read20 h 10");
  await expect(inAll).toContainText("Pace");
  await expect(screen.locator(".st-curve, .st-tile")).toHaveCount(0);
  await expect(screen).not.toContainText(/Time left|left|done ~|caught up/);
  await screen.getByRole("button", { name: "Back" }).click();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "info");
});

test("developer mode: the stats screen ends with the rows it's drawn from", async ({ page }) => {
  await openApp(page);
  await importBook(page, "long.epub", "Long Road");
  await seedReading(page);
  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("switch", { name: /Show reading stats/ }).click();
  await page.getByRole("switch", { name: /Developer mode/ }).click();
  await expect(page.getByRole("switch", { name: /Developer mode/ })).toHaveAttribute("aria-checked", "true");
  // Stored before the reload (the seeded rows are read at start).
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const req = indexedDB.open("webnovel-reader");
            req.onsuccess = () => {
              const get = req.result.transaction("kv").objectStore("kv").get("ui");
              get.onsuccess = () => {
                req.result.close();
                resolve(get.result?.dev);
              };
            };
          })
      )
    )
    .toBe("on");
  await page.goBack();
  await page.reload();
  await page.locator("#lib-body .st-strip").click();
  const dev = page.locator("#stats-screen .st-dev");
  await expect(dev).toContainText("Stored data");
  // 41 days of one row each: 40 × 30 min + 10 min = 20:10:00.
  await expect(dev.locator(".st-dev__bar")).toContainText("41 rows · 41 days · 20:10:00");
  await expect(dev.locator(".st-dev__day")).toHaveCount(30);
  await dev.getByRole("button", { name: "Show all 41 days" }).click();
  await expect(dev.locator(".st-dev__day")).toHaveCount(41);
  // Today's day opens onto its fields, its hours and its JSON.
  const day = dev.locator(".st-dev__day").first();
  await expect(day.locator("summary")).toContainText("0:10:00 · 1 row");
  await day.locator("summary").click();
  await expect(day).toContainText("Long Road");
  await expect(day).toContainText("21h 0:10:00");
  await expect(day.locator(".st-dev__json")).toContainText('"ms": 600000');
});

test("developer mode: each reading session is logged, in plain words", async ({ page, allowedErrors }) => {
  // The fake clock is a script Playwright injects into every frame; the
  // chapter's sandbox refuses it (as it should any script).
  allowedErrors.push(/Blocked script execution in 'about:srcdoc'/);
  await page.clock.install();
  await page.clock.resume();
  await openApp(page);
  await importBook(page, "long.epub", "Long Road");
  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("switch", { name: /Show reading stats/ }).click();
  await page.getByRole("switch", { name: /Developer mode/ }).click();
  await expect(page.getByRole("switch", { name: /Developer mode/ })).toHaveAttribute("aria-checked", "true");
  await page.goBack();

  // Five minutes of reading: a scroll every 30 s (under the 3-minute idle gap).
  await startReading(page, "Long Road");
  await expect(chapterTitle(page)).toHaveText("Chapter 1");
  for (let i = 1; i <= 10; i++) {
    await page.clock.fastForward(30_000);
    await scrollChapter(page, i / 12);
  }
  await leaveReader(page);

  await page.locator("#lib-body .st-strip").click();
  const dev = page.locator("#stats-screen .st-dev");
  // Today's row opens onto the session, to the minute.
  const day = dev.locator(".st-dev__day").first();
  await day.locator("summary").click();
  const entry = day.locator(".st-dev__entry");
  await expect(entry).toHaveCount(1);
  await expect(entry).toHaveText(
    /^Reading session · \d\d:\d\d → \d\d:\d\d · [45] minChapter 1 · [\d,]+ words$/
  );
  await expect(day.locator(".st-dev__json")).toContainText('"log": [');
});

test("stats v2: estimated (backfilled) time is shown, and marked as such", async ({ page }) => {
  await openApp(page);
  await importBook(page, "long.epub", "Long Road");
  await startReading(page, "Long Road");
  await leaveReader(page);
  await seedReading(page, 15); // timed for the last 15 days, estimated before
  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("switch", { name: /Show reading stats/ }).click();
  await page.getByRole("radio", { name: "Version 2" }).click();
  await expect.poll(() => storedStats(page)).toBe("v2"); // kept before the reload
  await page.reload();
  await page.locator("#lib-body .st-strip").click();
  const screen = page.locator("#stats-screen");
  const hero = screen.locator(".st-hero");
  const key = /^Estimated from your progress, before \w{3} \d+/;

  // This week was all timed: nothing marked.
  await expect(screen.locator(".st-hero__k")).toHaveText("This week");
  await expect(screen.locator(".st-hero__v")).not.toContainText("≈");
  await expect(hero.locator(".st-bars__seg.is-est, .st-estkey")).toHaveCount(0);

  // The year holds both: "≈", how much of it was estimated, striped bars and their key.
  await screen.getByRole("tab", { name: "Year" }).click();
  await expect(screen.locator(".st-hero__v")).toHaveText(/^≈ \d/);
  await expect(screen.locator(".st-hero__sub")).toContainText("13 h of it estimated"); // 26 days × 30 min
  await expect(hero.locator(".st-bars__seg.is-est").first()).toBeVisible();
  await expect(hero.locator(".st-estkey")).toHaveText(key);

  // The calendar stripes the estimated days, and a day picked there says so.
  await expect(screen.locator(".st-cal__day.is-est")).toHaveCount(26);
  await expect(screen.locator(".st-cal .st-estkey, .st-section .st-estkey").last()).toHaveText(key);
  await screen.locator(".st-cal__day.is-est").first().click();
  await expect(screen.getByRole("tab", { name: "Day" })).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__v")).toHaveText("≈ 30 min");
  await expect(screen.locator(".st-hero__sub")).toContainText("estimated from your progress");

  // The average over the whole history says which days it took as estimated.
  await expect(screen.locator(".st-avgpanel .st-avg__v")).toHaveText("≈ 30 min a day");
  await expect(screen.locator(".st-avgpanel")).toContainText(
    /Days before \w{3} \d+ are estimated from your progress/
  );

  await expect(screen.locator(".st-section", { hasText: "In all" })).toContainText(
    "Time read≈ 20 h 10 · 13 h of it estimated"
  );

  // The book's row and its own page carry the same marks.
  await screen.getByRole("tab", { name: "Year" }).click();
  await expect(screen.locator(".st-bookrow__time")).toHaveText(/^≈ /);
  await screen.locator(".st-bookrow", { hasText: "Long Road" }).click();
  await expect(screen.locator(".st-section", { hasText: "In all" })).toContainText(
    "Time read≈ 20 h 10 · 13 h of it estimated"
  );
});

// Reading rows for the books whose title contains `title`, `min` minutes a day
// on each of `daysAgo` (1 = yesterday), as the tracker stores them.
// `share`: the part of the book's words credited across those days (0 by default).
async function seedBookDays(page, title, daysAgo, min, share = 0) {
  await page.evaluate(
    ({ title, daysAgo, min, share }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("webnovel-reader");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction("books").objectStore("books").getAll();
          get.onsuccess = () => {
            const book = get.result.find((b) => b.title.includes(title));
            const bookId = book.id;
            const pad = (n) => String(n).padStart(2, "0");
            const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
            const today = new Date(Date.now() - 4 * 3600000);
            const tx = db.transaction("stats", "readwrite");
            for (const i of daysAgo) {
              const day = key(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i));
              const ms = min * 60000;
              const hours = new Array(24).fill(0);
              hours[21] = ms;
              tx.objectStore("stats").put({
                id: `${day}|${bookId}`,
                day,
                bookId,
                ms,
                paceMs: ms,
                words: Math.round(((book.wordCount || 0) * share) / daysAgo.length),
                chapters: 1,
                sessions: 1,
                best: ms,
                hours,
              });
            }
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        };
      }),
    { title, daysAgo, min, share }
  );
}

test("stats v2: one page, filtered — everything › a series › a volume, and back", async ({ page }) => {
  // A series of two volumes: Vol. 1 read over 10 days and finished, Vol. 2 begun.
  await openApp(page);
  await importBooks(page, "vol1.epub", "vol2.epub");
  await page.locator("#suggest-group").click();
  await expect(tiles(page)).toHaveCount(1);
  await tile(page, "Ember Saga").locator(".tile__cover").click();
  const vrows = page.locator("#info-screen .vrow");
  await longPress(page, vrows.first());
  await page.locator("#volume-card .text-btn", { hasText: "Mark as read" }).click();
  await expect(vrows.first()).toContainText("finished");
  await seedBookDays(page, "Vol. 1", [10, 9, 8, 7, 6, 5, 4, 3, 2, 1], 30);
  await seedBookDays(page, "Vol. 2", [1], 20);
  await page.goto("./");
  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("switch", { name: /Show reading stats/ }).click();
  await page.getByRole("radio", { name: "Version 2" }).click();
  await expect.poll(() => storedStats(page)).toBe("v2");
  await page.reload();
  await page.locator("#lib-body .st-strip").click();
  const screen = page.locator("#stats-screen");
  const title = screen.locator(".st-bar__title");
  const dayTab = screen.getByRole("tab", { name: "Day" });

  // Everything, yesterday: both volumes, as the series.
  await dayTab.click();
  await screen.getByRole("button", { name: "Previous day" }).click();
  await expect(screen.locator(".st-hero__v")).toHaveText("50 min");
  await expect(screen.locator(".st-section", { hasText: "Books" })).toContainText("Ember Saga");

  // Narrowed to the series, on the same day: its volumes are listed.
  await screen.locator(".st-bookrow", { hasText: "Ember Saga" }).click();
  await expect(screen.locator(".st-book__title")).toHaveText("Ember Saga");
  await expect(dayTab).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__k")).toHaveText("Yesterday");
  await expect(screen.locator(".st-hero__v")).toHaveText("50 min");
  const volumes = screen.locator(".st-section", { hasText: "Volumes" }).locator(".st-bookrow");
  await expect(volumes).toHaveCount(2);
  await expect(volumes.first()).toContainText("Vol. 1");
  await expect(screen.locator(".st-section", { hasText: "In all" })).toContainText("Time read5 h 20");

  // Narrowed to Vol. 1, still on that day. Finished: its average is over the
  // days it was read, not a window that keeps running after the end.
  await volumes.first().click();
  await expect(screen.locator(".st-book__title")).toContainText("Vol. 1");
  await expect(dayTab).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__v")).toHaveText("30 min");
  await expect(screen.locator(".st-section", { hasText: /Volumes|Books/ })).toHaveCount(0);
  const avg = screen.locator(".st-avgpanel");
  await expect(avg.locator(".st-head")).toContainText("while you read it");
  await expect(avg.locator(".st-avg__v")).toHaveText("30 min a day");
  await expect(avg).toContainText("Days you read10 of 10");
  await expect(avg.locator(".st-winbtn")).toHaveCount(0);

  // Back widens one step at a time, each page as it was left.
  await screen.getByRole("button", { name: "Back" }).click();
  await expect(screen.locator(".st-book__title")).toHaveText("Ember Saga");
  await expect(screen.locator(".st-hero__k")).toHaveText("Yesterday");
  await page.goBack();
  await expect(title).toHaveText("Reading");
  await expect(dayTab).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__v")).toHaveText("50 min");
  await page.goBack();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
});

test("stats v2: a long Books list shows the first five, and the rest on a tap", async ({ page }) => {
  // Six books read today: one more than the list shows at first.
  await openApp(page);
  const titles = [
    "Shadow Slave",
    "Old Format",
    "No Contents",
    "Long Road",
    "The Lamplighter",
    "Sneaky Script",
  ];
  await importBooks(
    page,
    "shadow-slave.epub",
    "ncx-only.epub",
    "no-toc.epub",
    "long.epub",
    "basic.epub",
    "scripted.epub"
  );
  await expect(tiles(page)).toHaveCount(6);
  for (const [i, t] of titles.entries()) await seedBookDays(page, t, [0], 10 + i);
  await page.goto("./");
  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("switch", { name: /Show reading stats/ }).click();
  await page.getByRole("radio", { name: "Version 2" }).click();
  await expect.poll(() => storedStats(page)).toBe("v2");
  await page.reload();
  await page.locator("#lib-body .st-strip").click();
  const screen = page.locator("#stats-screen");
  await screen.getByRole("tab", { name: "Day" }).click();

  const section = screen.locator(".st-section", { hasText: "Books" });
  const rows = section.locator(".st-bookrow");
  await expect(rows).toHaveCount(5);
  await section.getByRole("button", { name: "Show all 6" }).click();
  await expect(rows).toHaveCount(6);
  await expect(section).toContainText("Shadow Slave");

  // Still open on another period; folded back with a tap.
  await screen.getByRole("tab", { name: "Week" }).click();
  await expect(rows).toHaveCount(6);
  await section.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(5);
});

test("stats v2: a volume begun in the period fills from 0, and a glance isn't listed", async ({ page }) => {
  // Vol. 1 first read today, to the end — though the words credited fall 10 %
  // short of it. Vol. 2 (already marked read) only opened, for 20 seconds.
  await openApp(page);
  await importBooks(page, "vol1.epub", "vol2.epub");
  await page.locator("#suggest-group").click();
  await expect(tiles(page)).toHaveCount(1);
  await tile(page, "Ember Saga").locator(".tile__cover").click();
  const vrows = page.locator("#info-screen .vrow");
  for (const i of [0, 1]) {
    await longPress(page, vrows.nth(i));
    await page.locator("#volume-card .text-btn", { hasText: "Mark as read" }).click();
    await expect(vrows.nth(i)).toContainText("finished");
  }
  await seedBookDays(page, "Vol. 1", [0], 30, 0.9);
  await seedBookDays(page, "Vol. 2", [0], 1 / 3);
  await page.goto("./");
  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("switch", { name: /Show reading stats/ }).click();
  await page.getByRole("radio", { name: "Version 2" }).click();
  await expect.poll(() => storedStats(page)).toBe("v2");
  await page.reload();
  await page.locator("#lib-body .st-strip").click();
  const screen = page.locator("#stats-screen");
  await screen.getByRole("tab", { name: "Day" }).click();
  await screen.locator(".st-bookrow", { hasText: "Ember Saga" }).click();
  await expect(screen.locator(".st-book__title")).toHaveText("Ember Saga");

  const volumes = screen.locator(".st-section", { hasText: "Volumes" }).locator(".st-bookrow");
  await expect(volumes).toHaveCount(1);
  await expect(volumes.first()).toContainText("Vol. 1");
  await expect(volumes.first()).toContainText("+100%");
  await expect(volumes.first().locator(".st-bookrow__was")).toHaveAttribute("style", /width:\s*0(\.00)?%/);
});

test("the week strips pair each day with last week's", async ({ page }) => {
  await openApp(page);
  await importBook(page, "long.epub", "Long Road");
  await startReading(page, "Long Road");
  await leaveReader(page);
  await seedReading(page); // 30 min every day before today, 10 min today

  await page.locator("#lib-settings").click();
  await page.getByRole("tab", { name: "General" }).click();
  const sw = page.getByRole("switch", { name: /Show reading stats/ });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await page.goBack();
  const strip = page.locator("#lib-body .st-strip");
  await expect(strip).toBeVisible();
  await page.reload(); // the seeded rows are read at start-up
  await expect(strip.locator(".st-strip__v")).not.toHaveText("Nothing yet");
  const pairs = strip.locator(".st-strip__pair");
  await expect(pairs).toHaveCount(7);

  // Last week read every day, so every day — the ones ahead too — has its ghost,
  // full height (30 min is the most of either week).
  const ghosts = strip.locator(".st-strip__ghost");
  await expect(ghosts).toHaveCount(7);
  for (const h of await ghosts.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(h).toBeCloseTo(30, 0);

  // This week's bars stop at today (days turn at 4 AM): today's 10 min is a
  // third of a 30 min day, the days ahead have none.
  const now = new Date(Date.now() - 4 * 3600000);
  const todayIdx = (now.getDay() + 6) % 7;
  await expect(strip.locator(".st-strip__now:not(.is-empty)")).toHaveCount(todayIdx + 1);
  await expect(strip.locator(".st-strip__now.is-empty")).toHaveCount(6 - todayIdx);
  const today = strip.locator(".st-strip__day.is-today .st-strip__now");
  expect((await today.boundingBox()).height).toBeCloseTo(10, 0);

  // The book's own card on its info page pairs its days the same way.
  await tile(page, "Long Road").locator(".tile__cover").click();
  const card = page.locator("#info-screen [aria-label='Reading stats']");
  await expect(card.locator(".st-strip__pair")).toHaveCount(7);
  await expect(card.locator(".st-strip__ghost")).toHaveCount(7);
  await expect(card.locator(".st-strip__now:not(.is-empty)")).toHaveCount(todayIdx + 1);
});

// ---- What the clock counts (src/stats.js) -------------------------------------

// The reading time stored, all rows together, in seconds.
const storedSeconds = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open("webnovel-reader");
        req.onsuccess = () => {
          const get = req.result.transaction("stats").objectStore("stats").getAll();
          get.onsuccess = () => {
            req.result.close();
            resolve(Math.round(get.result.reduce((n, r) => n + r.ms, 0) / 1000));
          };
        };
      })
  );
// The app going to the background (true) or coming back (false).
const setHidden = (page, hidden) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
// Stored time is within a few real seconds of what was read on the fake clock.
async function expectStored(page, seconds) {
  await expect.poll(() => storedSeconds(page)).toBeGreaterThanOrEqual(seconds);
  expect(await storedSeconds(page)).toBeLessThan(seconds + 20);
}
async function readLongRoad(page, allowedErrors) {
  allowedErrors.push(/Blocked script execution in 'about:srcdoc'/);
  await page.clock.install();
  await page.clock.resume();
  await openApp(page);
  await importBook(page, "long.epub", "Long Road");
  await startReading(page, "Long Road");
  await expect(chapterTitle(page)).toHaveText("Chapter 1");
  await scrollChapter(page, 0.05);
}

test("reading time: a long pause still counts the screen you were on", async ({ page, allowedErrors }) => {
  await readLongRoad(page, allowedErrors);
  for (let i = 1; i <= 5; i++) {
    await page.clock.fastForward(240_000);
    await scrollChapter(page, 0.05 + i / 20);
  }
  await setHidden(page, true);
  await expectStored(page, 5 * 60);
});

test("reading time: the clock restarts on coming back, not at the first scroll", async ({
  page,
  allowedErrors,
}) => {
  await readLongRoad(page, allowedErrors);
  // 30 s read, 20 s in another app, 30 s read before scrolling on — ten times.
  for (let i = 1; i <= 10; i++) {
    await page.clock.fastForward(30_000);
    await setHidden(page, true);
    await page.clock.fastForward(20_000);
    await setHidden(page, false);
    await page.clock.fastForward(30_000);
    await scrollChapter(page, 0.05 + i / 20);
  }
  await setHidden(page, true);
  await expectStored(page, 10 * 60);
});

test("reading time: a second window adds to the day, it doesn't erase it", async ({
  page,
  context,
  allowedErrors,
}) => {
  await readLongRoad(page, allowedErrors);
  // The other window opens now, so its copy of the stats has none of what follows.
  const other = await context.newPage();
  await other.clock.install();
  await other.clock.resume();
  await openApp(other);
  await expect(tile(other, "Long Road")).toBeVisible();
  for (let i = 1; i <= 10; i++) {
    await page.clock.fastForward(60_000);
    await scrollChapter(page, 0.05 + i / 20);
  }
  await setHidden(page, true);
  await expectStored(page, 10 * 60);

  await startReading(other, "Long Road");
  await expect(chapterTitle(other)).toHaveText("Chapter 1");
  await scrollChapter(other, 0.7);
  await other.clock.fastForward(120_000);
  await scrollChapter(other, 0.8);
  await setHidden(other, true);
  await expectStored(other, 12 * 60);

  // And back in the first one, whose copy hasn't the other's two minutes.
  await setHidden(page, false);
  await page.clock.fastForward(60_000);
  await scrollChapter(page, 0.9);
  await setHidden(page, true);
  await expectStored(page, 13 * 60);
});

// ---- What is kept of each session, chapter and book ---------------------------

const storedRows = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open("webnovel-reader");
        req.onsuccess = () => {
          const get = req.result.transaction("stats").objectStore("stats").getAll();
          get.onsuccess = () => {
            req.result.close();
            resolve(get.result);
          };
        };
      })
  );
// Read the chapter on screen to its end, a screen every 40 s, staying on the last one too.
async function readToEnd(page, title) {
  await expect(chapterTitle(page)).toHaveText(title);
  await scrollChapter(page, 0);
  for (let i = 1; i <= 10; i++) {
    await page.clock.fastForward(40_000);
    await scrollChapter(page, i / 10);
    await page.waitForTimeout(120); // epub.js reports a position a moment after the scroll
  }
  await page.clock.fastForward(40_000);
}

test("saved: finish dates, words by session, re-reading, a pace over whole chapters", async ({
  page,
  allowedErrors,
}) => {
  allowedErrors.push(/Blocked script execution in 'about:srcdoc'/);
  await page.clock.install();
  await page.clock.resume();
  await openApp(page);
  await importBook(page, "ncx-only.epub", "Old Format");
  await startReading(page, "Old Format");
  await expect // counted: the words credited are the book's own
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const req = indexedDB.open("webnovel-reader");
            req.onsuccess = () => {
              const get = req.result.transaction("books").objectStore("books").getAll();
              get.onsuccess = () => {
                req.result.close();
                resolve(!!get.result[0]?.chapterWords);
              };
            };
          })
      )
    )
    .toBe(true);
  for (const n of [1, 2, 3]) {
    await readToEnd(page, `Chapter ${n}`);
    if (n < 3) await page.locator("#btn-next").evaluate((b) => b.click());
  }
  await setHidden(page, true);
  await expect.poll(async () => (await storedRows(page))[0]?.finished?.length).toBe(3);
  const [first] = await storedRows(page);
  expect(first.finished.map((f) => f.ch)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
  expect(first.finished.every((f) => f.at > 0 && !f.again)).toBe(true);
  expect(first.bookFinished).toBe(first.finished[2].at);
  // The last screen of each chapter is in the pace: all the time was first reading.
  expect(first.paceMs).toBe(first.ms);
  expect(first.log).toHaveLength(1);
  expect(first.log[0]).toMatchObject({ first: "Chapter 1", last: "Chapter 3" });
  expect(first.log[0].words).toBeCloseTo(first.words, 3);
  expect(first.log[0].reread).toBeUndefined();

  // Back to a finished chapter: its time and words are a re-read's.
  await setHidden(page, false);
  await page.locator("#btn-prev").evaluate((b) => b.click());
  await readToEnd(page, "Chapter 2");
  await setHidden(page, true);
  await expect.poll(async () => (await storedRows(page))[0].finished.length).toBe(4);
  const [again] = await storedRows(page);
  expect(again.finished[3]).toMatchObject({ ch: "Chapter 2", again: 1 });
  expect(again).toMatchObject({ words: first.words, chapters: 3, bookFinished: first.bookFinished });
  const s = again.log[0];
  expect(s.last).toBe("Chapter 2");
  expect(s.reread).toBeGreaterThan(400_000);
  expect(again.ms - again.paceMs).toBe(s.reread);
  expect(Math.round(s.rereadWords)).toBe(Math.round(first.words / 3));
});

test("saved: what a session's uncounted time was", async ({ page, allowedErrors }) => {
  await readLongRoad(page, allowedErrors);
  const read = async (s, f) => {
    await page.clock.fastForward(s * 1000);
    await scrollChapter(page, f);
  };
  await read(60, 0.1);
  await read(300, 0.2); // looked up: a minute counted, four paused
  for (let i = 0; i < 2; i++) {
    await setHidden(page, true);
    await page.clock.fastForward(50_000);
    await setHidden(page, false);
    await read(60, 0.3 + i / 10);
  }
  await leaveReader(page);
  await page.clock.fastForward(30_000);
  await startReading(page, "Long Road");
  await scrollChapter(page, 0.5);
  await read(60, 0.6);
  await setHidden(page, true);
  await expect.poll(async () => (await storedRows(page))[0]?.log[0]?.left).toBeGreaterThanOrEqual(30_000);
  const [{ log }] = await storedRows(page);
  expect(log).toHaveLength(1);
  const [s] = log;
  expect(Math.round(s.pause / 60_000)).toBe(4);
  expect(s.outs).toBe(2);
  expect(Math.round(s.out / 10_000)).toBe(10);
  // Nothing unexplained: start to end is what was read plus what wasn't.
  expect(s.ms + s.pause + s.out + s.left).toBe(s.to - s.from);
});

test("saved: a deleted book's reading keeps its title", async ({ page }) => {
  await openApp(page);
  await importBook(page, "long.epub", "Long Road");
  await seedReading(page);
  await page.reload();
  await longPress(page, tile(page, "Long Road").locator(".tile__cover"));
  await page
    .getByRole("button", { name: /^Delete/ })
    .first()
    .click();
  await page.locator("#confirm-sheet").getByRole("button", { name: "Delete" }).click();
  await expect(tiles(page)).toHaveCount(0);
  const rows = await storedRows(page);
  expect(rows).toHaveLength(41);
  for (const r of rows) expect(r.book.title).toBe("Long Road");
  expect(rows.reduce((n, r) => n + r.ms, 0)).toBe((40 * 30 + 10) * 60_000);
});
