// The phone's Back, everywhere: one visible level up each time — the top sheet,
// else the screen's structural parent — down to the library, where the next
// Back leaves the app. Every test here also runs under helpers.js's
// `skippedHistory` guard: Chrome's real Back button skips all of a page's
// entries once it adds one without a user activation, which is how
// reader → Back → Back used to close the app (src/router.js).
import {
  test,
  expect,
  openApp,
  importBooks,
  tiles,
  tile,
  startReading,
  openDrawer,
  chapter,
} from "./helpers.js";

const route = (page) => page.locator("#app");
const at = (page, r) => expect(route(page)).toHaveAttribute("data-route", r);

/** Back from the library leaves the app (here: to the blank page the tab started on). */
async function backLeavesApp(page) {
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
}

/** A fresh tab on the app, as an installed app launches: nothing under the library but a blank page. */
async function launch(context) {
  const page = await context.newPage();
  await openApp(page);
  return page;
}

/** Import two look-alike volumes and group them into the "Ember Saga" series. */
async function makeSeries(page) {
  await importBooks(page, "vol1.epub", "vol2.epub");
  await page.locator("#suggest-group").click();
  await expect(tiles(page)).toHaveCount(1);
  await expect(tile(page, "Ember Saga").locator(".tile__meta")).toHaveText("2 volumes");
}

test.describe("Back", () => {
  test("reader → Back → series page → Back → library: the app stays open", async ({ page, context }) => {
    await openApp(page);
    await makeSeries(page);
    await startReading(page, "Ember Saga");
    await chapter(page).locator("p").first().waitFor();

    // A fresh launch, straight into the book from the Continue card: there's
    // no series entry under the reader, yet Back goes there, then home.
    const app = await launch(context);
    await app.locator(".continue-card").click();
    await at(app, "reader");
    await app.goBack();
    await at(app, "info");
    await expect(app.locator("#info-screen")).toContainText("Ember Saga");
    await app.goBack();
    await at(app, "library");
    await backLeavesApp(app);
  });

  test("the same way in through the series page", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await makeSeries(page);
    await startReading(page, "Ember Saga");
    await page.goBack();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("the in-app back buttons go up, not on top: Back from the library still leaves", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "basic.epub");
    // Info's ‹ → library.
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await at(page, "info");
    await page.locator("#info-screen .info-bar__back").click();
    await at(page, "library");
    // The reader's drawer → Home.
    await startReading(page, "The Lamplighter");
    await openDrawer(page);
    await page.locator("#drawer-home").click();
    await at(page, "library");
    // Settings' ‹.
    await page.locator("#lib-settings").click();
    await at(page, "settings");
    await page.locator("#settings-screen [aria-label='Back']").first().click();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("the drawer's book block goes up to the book's page; Back then goes home", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "basic.epub");
    await startReading(page, "The Lamplighter");
    await openDrawer(page);
    await page.locator("#drawer-book").click();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("a volume's sheet: Continue → reader → Back → series → Back → library", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await makeSeries(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await at(page, "info");
    await page.locator(".vrow").first().click({ button: "right" });
    await expect(page.locator(".vsheet__continue")).toBeVisible();
    // Back closes the sheet first…
    await page.goBack();
    await expect(page.locator("#volume-sheet")).toBeHidden();
    await at(page, "info");
    // …and Continue from it takes over its entry.
    await page.locator(".vrow").first().click({ button: "right" });
    await page.locator(".vsheet__continue").click();
    await at(page, "reader");
    await page.goBack();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("Chapters → a chapter → reader → Back to the book's page, then home", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "long.epub");
    await tile(page, "Long Road").locator(".tile__cover").click();
    await page.locator("#info-screen .cprev__seeall").first().click();
    await at(page, "chapters");
    await page.locator("#chapters-screen .ch-row", { hasText: "Chapter 12" }).first().click();
    await at(page, "reader");
    await page.goBack();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("Chapters' ‹ goes up to the book's page", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "long.epub");
    await tile(page, "Long Road").locator(".tile__cover").click();
    await page.locator("#info-screen .cprev__seeall").first().click();
    await at(page, "chapters");
    await page.locator("#chapters-screen .ch-bar [aria-label='Back']").click();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("a sheet closed by its button, then Back at once: one level up, not a dead press", async ({
    page,
  }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "basic.epub");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await page.locator("#info-screen [aria-label='More']").first().click();
    await page.locator("#action-sheet .action-item", { hasText: "Edit details" }).click();
    await expect(page.locator("#editor")).toBeVisible();
    await page.locator("#editor [aria-label='Cancel']").click();
    await expect(page.locator("#editor")).toBeHidden();
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("a menu item that opens a second sheet: Back closes it, then leaves the screen", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "basic.epub");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await page.locator("#info-screen [aria-label='More']").first().click();
    await page.locator("#action-sheet .action-item", { hasText: "Delete book" }).click();
    await expect(page.locator("#confirm-sheet")).toBeVisible();
    await expect(page.locator("#action-sheet")).toBeHidden();
    await page.goBack();
    await expect(page.locator("#confirm-sheet")).toBeHidden();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });

  test("deleting a book from its page lands on the library, and Back then leaves", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "basic.epub", "long.epub");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await page.locator("#info-screen [aria-label='More']").first().click();
    await page.locator("#action-sheet .action-item", { hasText: "Delete book" }).click();
    await page.locator("#confirm-ok").click();
    await at(page, "library");
    await expect(tile(page, "The Lamplighter")).toHaveCount(0);
    await backLeavesApp(page);
  });

  test("a reload deep in the app starts on the library, and Back then leaves", async ({ page }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "basic.epub");
    await startReading(page, "The Lamplighter");
    await page.reload();
    await at(page, "library");
    await expect(tile(page, "The Lamplighter")).toBeVisible();
    await backLeavesApp(page);
  });

  test("a sheet raised without a tap (a drop, after a Back) doesn't cost the app its history", async ({
    page,
  }) => {
    await page.goto("about:blank");
    await openApp(page);
    await importBooks(page, "basic.epub");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    // Two look-alike volumes with no tap since that Back (as a drop would
    // bring them): their grouping offer has no user activation behind it, so
    // it can't have an entry of its own yet (the guard checks none is pushed).
    await importBooks(page, "vol1.epub", "vol2.epub");
    await expect(page.locator("#suggest-sheet")).toBeVisible();
    await page.locator("#suggest-keep").click();
    await expect(page.locator("#suggest-sheet")).toBeHidden();
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await at(page, "info");
    await page.goBack();
    await at(page, "library");
    await backLeavesApp(page);
  });
});
