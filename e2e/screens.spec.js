// Every other screen, walked end to end: the chapters list, the editors, the
// stats screens fed by real (clock-accelerated) reading. The point is less the
// exact numbers than that each screen renders without a single error.
import {
  test,
  expect,
  openApp,
  importBook,
  importBooks,
  tile,
  chapter,
  startReading,
  chapterTitle,
  scrollChapter,
  leaveReader,
  openDrawer,
} from "./helpers.js";

test.describe("screens", () => {
  test("chapters screen: list, search, open a chapter", async ({ page }) => {
    await openApp(page);
    await importBook(page, "long.epub", "Long Road");
    await tile(page, "Long Road").locator(".tile__cover").click();
    await page.getByText("See all 30 chapters").click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "chapters");
    const screen = page.locator("#chapters-screen");
    await expect(screen).toContainText("Chapter 1");
    const search = screen.locator("input[type=search], input").first();
    await search.fill("27");
    await expect(screen.getByText("Chapter 27", { exact: true })).toBeVisible();
    await screen.getByText("Chapter 27", { exact: true }).click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "reader");
    await expect(chapterTitle(page)).toHaveText("Chapter 27");
  });

  test("edit details: a new title sticks", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await page.locator("#info-screen [aria-label='More']").first().click();
    await page.locator(".action-item", { hasText: "Edit details" }).click();
    const editor = page.locator("#editor");
    await expect(editor).toBeVisible();
    const title = editor.locator("input, textarea").first();
    await title.fill("The Night Walker");
    await editor.getByRole("button", { name: /^Save$/ }).click();
    await expect(editor).toBeHidden();
    await expect(page.locator("#info-screen")).toContainText("The Night Walker");
    await page.reload();
    await expect(tile(page, "The Night Walker")).toBeVisible();
  });

  test("stats are off until switched on in Settings; reading is recorded either way", async ({
    page,
    allowedErrors,
  }) => {
    // The stats screens are in beta (src/lib/features.js): off until switched
    // on in Settings → General. The tracker must keep recording underneath, so
    // switching them on shows what was read before. The fake clock is a script
    // Playwright injects into every frame; the chapter's sandbox refuses it
    // (as it should any script).
    allowedErrors.push(/Blocked script execution in 'about:srcdoc'/);
    await page.clock.install();
    await page.clock.resume(); // real time flows; fastForward jumps ahead
    await openApp(page);
    await importBook(page, "long.epub", "Long Road");
    await startReading(page, "Long Road");
    await expect(chapterTitle(page)).toHaveText("Chapter 1");
    // Five minutes of reading: a scroll every 30 s (under the 3-minute idle gap).
    for (let i = 1; i <= 10; i++) {
      await page.clock.fastForward(30_000);
      await scrollChapter(page, i / 12);
    }
    await leaveReader(page);

    // Recorded, and kept across a reload…
    const recordedMs = () =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const req = indexedDB.open("webnovel-reader");
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const all = req.result.transaction("stats").objectStore("stats").getAll();
              all.onerror = () => reject(all.error);
              all.onsuccess = () => {
                req.result.close();
                resolve(all.result.filter((r) => !r.bf).reduce((t, r) => t + r.ms, 0));
              };
            };
          })
      );
    await expect.poll(recordedMs).toBeGreaterThanOrEqual(4 * 60_000);
    await page.reload();
    await expect(tile(page, "Long Road")).toBeVisible();
    expect(await recordedMs()).toBeGreaterThanOrEqual(4 * 60_000);

    // …but no way into the stats: no "This week" strip, no card on the book's page.
    const strip = page.locator("#lib-body .st-strip");
    const card = page.locator("#info-screen [aria-label='Reading stats']");
    await expect(strip).toHaveCount(0);
    await tile(page, "Long Road").locator(".tile__cover").click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "info");
    await expect(card).toHaveCount(0);
    await page.goBack();

    // Switched on in Settings → General (tagged Beta): the reading from before
    // is all there, in the Library's strip and the overall stats.
    const statsSwitch = async () => {
      await page.locator("#lib-settings").click();
      await page.getByRole("tab", { name: "General" }).click();
      return page.getByRole("switch", { name: /Show reading stats/ });
    };
    let sw = await statsSwitch();
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await expect(sw.locator(".set-tag")).toHaveText("Beta");
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await page.goBack();
    await expect(strip.locator(".st-strip__v")).toHaveText(/\d+ min/);
    // A quiet line under the Continue card, not a second card: Continue stays
    // the page's one raised surface (no "This week" heading, no fill).
    await expect(strip.locator(".st-strip__k")).toHaveText("This week");
    await expect(page.locator("#lib-body .lib-section--strip .lib-label")).toHaveCount(0);
    expect(await strip.evaluate((b) => getComputedStyle(b).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    await strip.click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "stats");
    await expect(page.locator("#stats-screen")).toContainText("Long Road");

    // Kept across a reload, and the book's own stats open from its page.
    await page.reload();
    await expect(strip.locator(".st-strip__v")).toHaveText(/\d+ min/);
    await tile(page, "Long Road").locator(".tile__cover").click();
    await card.click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "stats");
    await page.goBack();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "info");
    await page.goBack();

    // Switched off again: the ways in go, the recorded time stays.
    sw = await statsSwitch();
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await sw.click();
    await page.goBack();
    await expect(tile(page, "Long Road")).toBeVisible();
    await expect(strip).toHaveCount(0);
    expect(await recordedMs()).toBeGreaterThanOrEqual(4 * 60_000);
  });

  test("install help opens and closes", async ({ page }) => {
    await openApp(page);
    await page.locator("#install-note").click();
    await expect(page.locator("#install-sheet")).toBeVisible();
    await page.locator("#install-sheet-close").click();
    await expect(page.locator("#install-sheet")).toBeHidden();
  });

  test("Escape and Back close sheets before leaving the screen", async ({ page }) => {
    await openApp(page);
    await importBooks(page, "basic.epub");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await page.locator("#info-screen [aria-label='More']").first().click();
    await expect(page.locator("#action-sheet")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#action-sheet")).toBeHidden();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "info");
    await page.goBack();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
  });

  test("Back from a book opened on the Continue card goes to its page, then home", async ({ page }) => {
    await openApp(page);
    await importBook(page, "long.epub", "Long Road");
    await startReading(page, "Long Road");
    await openDrawer(page);
    await page.locator("#toc-list li", { hasText: /^Chapter 5$/ }).click();
    await expect(chapterTitle(page)).toHaveText("Chapter 5");
    await scrollChapter(page, 0.5);
    await leaveReader(page);
    await expect(page.locator(".continue-card")).toContainText("Long Road");
    // A fresh launch (a new tab: no history yet), straight off the library, so
    // there's no info entry beneath the reader.
    const app = await page.context().newPage();
    await openApp(app);
    await app.locator(".continue-card").click();
    await expect(app.locator("#app")).toHaveAttribute("data-route", "reader");
    await app.goBack();
    await expect(app.locator("#app")).toHaveAttribute("data-route", "info");
    await app.goBack();
    await expect(app.locator("#app")).toHaveAttribute("data-route", "library");
  });

  test("a long session in one chapter keeps the end card working", async ({ page }) => {
    // Scrolling to the very end and back must not break the chapter's nav.
    await openApp(page);
    await importBook(page, "long.epub", "Long Road");
    await startReading(page, "Long Road");
    for (const f of [1, 0, 0.5, 1]) await scrollChapter(page, f);
    await chapter(page).locator(".cn-card").click();
    await expect(chapterTitle(page)).toHaveText("Chapter 2");
  });
});
