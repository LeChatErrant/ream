import { test, expect, openApp, importBook, importBooks, tiles, tile } from "./helpers.js";

test.describe("library", () => {
  test("starts empty, with the version in the footer", async ({ page }) => {
    await openApp(page);
    await expect(page.locator(".empty__title")).toHaveText("No books yet");
    await expect(page.locator("#app-version")).toHaveText(/^\d+\.\d+\.\d+ · \w+$/);
    await expect(tiles(page)).toHaveCount(0);
  });

  test("imports an EPUB with its title, cover and chapter count", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    const t = tile(page, "The Lamplighter");
    await expect(t.locator(".tile__meta")).toHaveText("3 chapters");
    // The cover image came out of the epub.
    await expect(t.locator(".tile__cover img")).toHaveAttribute("src", /^blob:/);
    await expect(page.locator(".lib-label").filter({ hasText: "All books" })).toHaveText("All books · 1");
  });

  test("keeps the library across a reload", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await importBook(page, "ncx-only.epub", "Old Format");
    await page.reload();
    await expect(tile(page, "The Lamplighter")).toBeVisible();
    await expect(tile(page, "Old Format")).toBeVisible();
  });

  test("imports several files picked at once", async ({ page }) => {
    await openApp(page);
    await importBooks(page, "basic.epub", "ncx-only.epub", "no-toc.epub", "text.pdf");
    await expect(tiles(page)).toHaveCount(4);
    await expect(tile(page, "No Contents").locator(".tile__meta")).toHaveText("3 chapters");
    await expect(tile(page, "Printed Matter").locator(".tile__meta")).toHaveText("3 chapters");
  });

  test("handles non-ASCII titles and authors", async ({ page }) => {
    await openApp(page);
    await importBook(page, "unicode.epub", "Élan & Ünïcode “Quotes”");
    await tile(page, "Élan & Ünïcode").locator(".tile__cover").click();
    await expect(page.locator("#info-screen")).toContainText("Zoë Ångström");
  });

  test("search filters the shelf", async ({ page }) => {
    await openApp(page);
    await importBooks(page, "basic.epub", "ncx-only.epub");
    await expect(tiles(page)).toHaveCount(2);
    const search = page.locator("#lib-search-input");
    if (!(await search.isVisible())) await page.locator("#lib-search").click();
    await search.fill("lamp");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "The Lamplighter")).toBeVisible();
    await search.fill("nothing like this");
    await expect(tiles(page)).toHaveCount(0);
    await search.fill("");
    await expect(tiles(page)).toHaveCount(2);
  });

  test("deletes a book, for good", async ({ page }) => {
    await openApp(page);
    await importBooks(page, "basic.epub", "ncx-only.epub");
    await expect(tiles(page)).toHaveCount(2);
    await tile(page, "Old Format").locator(".tile__cover").click();
    await page.locator("#info-screen [aria-label='More']").first().click();
    await page.locator(".action-item", { hasText: /^Delete/ }).click();
    await page.locator("#confirm-ok").click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
    await expect(tiles(page)).toHaveCount(1);
    await page.reload();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "The Lamplighter")).toBeVisible();
  });

  test("sort button opens a picker with the current order ticked", async ({ page }) => {
    await openApp(page);
    await importBook(page, "ncx-only.epub", "Old Format");
    await importBook(page, "basic.epub", "The Lamplighter");
    const titles = () => tiles(page).locator(".tile__title").allInnerTexts();
    expect(await titles()).toEqual(["The Lamplighter", "Old Format"]); // most recent first
    // The chevron promises a menu: tapping opens the picker, it doesn't flip the order.
    await page.locator(".sort-btn").click();
    const card = page.locator("#action-card");
    await expect(card.locator(".action-title")).toHaveText(/Sort by/i);
    await expect(card.locator('.action-item[aria-current="true"]')).toHaveText("Recent");
    expect(await titles()).toEqual(["The Lamplighter", "Old Format"]);
    await card.getByRole("button", { name: "Title" }).click();
    await expect(page.locator("#action-sheet")).toBeHidden();
    await expect(page.locator(".sort-btn")).toHaveText(/Title/);
    expect(await titles()).toEqual(["Old Format", "The Lamplighter"]);
    // The choice is saved in the background; reload once it has landed.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            new Promise((resolve) => {
              const req = indexedDB.open("webnovel-reader");
              req.onsuccess = () => {
                const get = req.result.transaction("kv").objectStore("kv").get("ui");
                get.onsuccess = () => resolve(get.result?.sort);
              };
            })
        )
      )
      .toBe("title");
    await page.reload();
    await expect(page.locator(".sort-btn")).toHaveText(/Title/); // remembered
    await page.locator(".sort-btn").click();
    await expect(page.locator('#action-card .action-item[aria-current="true"]')).toHaveText("Title");
  });
});

test.describe("shelf alignment", () => {
  test("series, book and Import tiles line up in a row", async ({ page }) => {
    await openApp(page);
    await importBooks(page, "vol1.epub", "vol2.epub");
    await page.locator("#suggest-group").click();
    await expect(tiles(page)).toHaveCount(1);
    // A long title wraps to two lines, making its tile the row's tallest: the
    // Import tile (a <button>) must not centre itself in the extra height.
    await importBook(page, "unicode.epub", "Élan & Ünïcode “Quotes”");
    const box = (loc) => loc.boundingBox();
    const series = await box(tile(page, "Ember Saga").locator(".series-stack"));
    const book = await box(tile(page, "Élan").locator(".tile__cover"));
    const imp = await box(page.locator(".tile--import .import-box"));
    for (const b of [series, imp]) {
      expect(Math.abs(b.y - book.y)).toBeLessThan(1);
      expect(Math.abs(b.y + b.height - (book.y + book.height))).toBeLessThan(1);
    }
    // Titles sit on one line too.
    const t1 = await box(tile(page, "Ember Saga").locator(".tile__title"));
    const t2 = await box(tile(page, "Élan").locator(".tile__title"));
    expect(Math.abs(t1.y - t2.y)).toBeLessThan(1);
  });
});

test.describe("multi-select", () => {
  // A held finger: the long-press that starts a selection on a phone.
  async function longPress(page, loc) {
    await loc.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });
    await page.waitForTimeout(600);
    await loc.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true });
  }
  // A shelf with one series (Ember Saga, 2 volumes) and two standalone books.
  async function shelf(page) {
    await openApp(page);
    await importBooks(page, "vol1.epub", "vol2.epub");
    await page.locator("#suggest-group").click();
    await expect(tiles(page)).toHaveCount(1); // the two volumes have become one series tile
    await importBook(page, "basic.epub", "The Lamplighter");
    await importBook(page, "ncx-only.epub", "Old Format");
    await expect(tiles(page)).toHaveCount(3);
  }
  const bar = (page) => page.locator("#select-bar");

  test("a series and a book are selected together and deleted at once", async ({ page }) => {
    await shelf(page);
    await longPress(page, tile(page, "Ember Saga"));
    await expect(bar(page)).toBeVisible();
    await expect(page.locator("#select-count")).toHaveText("1 selected");
    await expect(tile(page, "Ember Saga")).toHaveClass(/tile--selected/);
    await expect(page.locator("#select-more")).toBeVisible(); // one item: its own actions

    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await expect(page.locator("#select-count")).toHaveText("2 selected");
    await expect(page.locator("#select-more")).toBeHidden();

    await page.locator("#select-delete").click();
    await expect(page.locator("#confirm-title")).toHaveText("Delete 1 series and 1 book?");
    await expect(page.locator("#confirm-body")).toContainText("1 series (2 volumes) and 1 book");
    await page.locator("#confirm-ok").click();
    await expect(bar(page)).toBeHidden();
    await expect(tiles(page)).toHaveCount(1);
    await page.reload();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "Old Format")).toBeVisible();
  });

  test("a series with books selected takes them in as volumes", async ({ page }) => {
    await shelf(page);
    await longPress(page, tile(page, "The Lamplighter"));
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await expect(page.locator("#select-group")).toHaveText(/Add to/);
    await page.locator("#select-group").click();
    await expect(bar(page)).toBeHidden();
    await expect(tiles(page)).toHaveCount(2);
    await expect(tile(page, "Ember Saga").locator(".tile__meta")).toHaveText("3 volumes");
  });

  test("Select all takes the whole shelf; two series can't be grouped", async ({ page }) => {
    await shelf(page);
    await importBooks(page, "ash1.epub", "ash2.epub");
    await page.locator("#suggest-group").click();
    await expect(tiles(page)).toHaveCount(4);
    await longPress(page, tile(page, "Old Format"));
    await expect(page.locator("#select-group")).toBeDisabled(); // one book: nothing to group yet
    await page.locator("#select-all").click();
    await expect(page.locator("#select-count")).toHaveText("4 selected");
    await expect(page.locator("#lib-body .tile--selected")).toHaveCount(4);
    await expect(page.locator("#select-all")).toBeHidden();
    await expect(page.locator("#select-group")).toBeHidden();
  });

  test("the bar's ⋯ opens the one selected series' menu", async ({ page }) => {
    await shelf(page);
    await longPress(page, tile(page, "Ember Saga"));
    await page.locator("#select-more").click();
    await expect(bar(page)).toBeHidden();
    await expect(page.locator(".action-item", { hasText: "Series details" })).toBeVisible();
  });

  test("a right-click on a series still opens its menu", async ({ page }) => {
    await shelf(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click({ button: "right" });
    await expect(page.locator(".action-item", { hasText: "Series details" })).toBeVisible();
    await expect(bar(page)).toBeHidden();
  });
});
