// The second version of the stats screen (src/statsview2.js), picked in
// Settings → General: how much in a given day / week / month / year, and how
// much on average over a window — fed by 40 days of seeded reading.
import {
  test,
  expect,
  openApp,
  importBook,
  tile,
  startReading,
  leaveReader,
  chapterTitle,
  scrollChapter,
} from "./helpers.js";

// 30 min a day for the 40 days before today, 10 min today, as the tracker
// stores them (src/stats.js): one row per book per reading day (4 AM turn).
async function seedReading(page) {
  await page.evaluate(
    () =>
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
              tx.objectStore("stats").put({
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
              });
            }
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        };
      })
  );
}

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
  const stored = () =>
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
  await expect.poll(stored).toBe("v2");
  await page.reload();
  await expect(page.locator("#lib-body .st-strip")).toBeVisible();
  await page.locator("#lib-body .st-strip").click();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "stats");
  const screen = page.locator("#stats-screen");

  // 1. This week to begin with, against the average day.
  await expect(screen.locator(".st-hero__k")).toHaveText("This week");
  await expect(screen.locator(".st-chart__note")).toHaveText("dashed: average day 30 min");
  await expect(screen.locator(".st-books")).toContainText("Long Road");

  // Day: today, then yesterday with ‹.
  await screen.getByRole("tab", { name: "Day" }).click();
  await expect(screen.locator(".st-hero__k")).toHaveText("Today");
  await expect(screen.locator(".st-hero__v")).toHaveText("10 min");
  await expect(screen.locator(".st-hero__cmp")).toContainText("20 min less than your average day (30 min)");
  await screen.getByRole("button", { name: "Previous day" }).click();
  await expect(screen.locator(".st-hero__k")).toHaveText("Yesterday");
  await expect(screen.locator(".st-hero__v")).toHaveText("30 min");
  await expect(screen.locator(".st-hero__cmp")).toContainText("About your average day");

  // 2. The average: 40 days of history, so 12 weeks and up aren't there yet
  // and the whole history stands in for them.
  const avg = screen.locator(".st-avgpanel");
  await expect(avg.getByRole("tab", { name: "Average, since you started" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(avg.getByRole("tab", { name: "Average, last 12 weeks" })).toBeDisabled();
  await expect(avg.locator(".st-note")).toContainText("over 40 days");
  await expect(avg.locator(".st-note")).toContainText("not enough history yet for the last 12 weeks");
  await avg.getByRole("tab", { name: "Average, last 4 weeks" }).click();
  await expect(avg.getByRole("tab", { name: "Average, last 4 weeks" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(avg.locator(".st-tile__v")).toHaveText(["30 min", "3 h 30", "15 h 13"]);
  await expect(avg.locator(".st-note")).toContainText("over 28 days");

  // A day tapped on the heatmap opens in the Day tab.
  await screen.locator(".st-cal__day.l1, .st-cal__day.l2, .st-cal__day.l3, .st-cal__day.l4").first().click();
  await expect(screen.getByRole("tab", { name: "Day" })).toHaveAttribute("aria-selected", "true");
  await expect(screen.locator(".st-hero__v")).toHaveText("30 min");

  // The book's own screen is the second version too.
  await page.goBack();
  await tile(page, "Long Road").locator(".tile__cover").click();
  await page.locator("#info-screen [aria-label='Reading stats']").click();
  await expect(screen.locator(".st-avgpanel")).toBeVisible();
  await expect(screen.getByRole("tab", { name: "Day" })).toBeVisible();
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
  const last = dev.locator(".st-dev__log").first().locator(".st-dev__entry");
  await expect(last).toHaveCount(1);
  await expect(last).toContainText(/Today · Reading session · Long Road · \d\d:\d\d → \d\d:\d\d · [45] min/);
  await expect(last.locator(".st-dev__exact")).toHaveText(/^0:0[45]:\d\d$/);
  // The day's row tells the same in a sentence, and lists the session.
  const day = dev.locator(".st-dev__day").first();
  await day.locator("summary").click();
  await expect(day.locator(".st-dev__summary")).toHaveText(
    /^Read [45] min in 1 sitting \(longest [45] min\), between \d\d:00 and \d\d:00\./
  );
  await expect(day.locator(".st-dev__entry")).toContainText(
    /Reading session · \d\d:\d\d → \d\d:\d\d · [45] min/
  );
  await expect(day.locator(".st-dev__json")).toContainText('"log": [');
});
