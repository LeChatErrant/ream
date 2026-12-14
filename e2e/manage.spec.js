// Library management — everything that reshapes the shelf: grouping, renaming,
// reordering, adding and removing volumes, deleting. Each test checks what the
// person meant to happen (and that it survives a fresh launch), not just that
// a button ran: "Remove from series" once deleted the volume it named.
import {
  test,
  expect,
  openApp,
  importBook,
  importBooks,
  tiles,
  tile,
  longPress,
  fixture,
} from "./helpers.js";

const bar = (page) => page.locator("#select-bar");
const seriesTiles = (page) => page.locator("#lib-body .tile--series");
const bookTitles = (page) =>
  page.locator("#lib-body .tile:not(.tile--series):not(.tile--import) .tile__title");
const vrows = (page) => page.locator("#info-screen .vrow");

/** The info page's ⋯ menu, then one of its items. */
async function infoMenu(page, item) {
  await page.locator("#info-screen [aria-label='More']").first().click();
  await page.locator(".action-item", { hasText: item }).click();
}

/** Two look-alikes grouped on import: "Ember Saga", 2 volumes (3 with vol3). */
async function emberSaga(page, withThird = false) {
  await openApp(page);
  await importBooks(page, "vol1.epub", "vol2.epub", ...(withThird ? ["vol3-labelled.epub"] : []));
  await page.locator("#suggest-group").click();
  await expect(tiles(page)).toHaveCount(1);
}

/** Two unrelated books (no grouping suggestion). */
async function twoBooks(page) {
  await openApp(page);
  await importBook(page, "basic.epub", "The Lamplighter");
  await importBook(page, "ncx-only.epub", "Old Format");
  await expect(tiles(page)).toHaveCount(2);
}

test.describe("selection", () => {
  test("two books selected become a series you name", async ({ page }) => {
    await twoBooks(page);
    await longPress(page, tile(page, "The Lamplighter"));
    await tile(page, "Old Format").locator(".tile__cover").click();
    await page.locator("#select-group").click();
    await expect(page.locator("#name-sheet")).toBeVisible();
    await page.locator("#name-input").fill("Two Tales");
    await page.locator("#name-confirm").click();
    await expect(bar(page)).toBeHidden();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "Two Tales").locator(".tile__meta")).toHaveText("2 volumes");
    await page.reload();
    await expect(tile(page, "Two Tales").locator(".tile__meta")).toHaveText("2 volumes");
  });

  test("cancelling the name or the delete changes nothing; Escape ends the selection", async ({ page }) => {
    await twoBooks(page);
    await longPress(page, tile(page, "The Lamplighter"));
    await tile(page, "Old Format").locator(".tile__cover").click();
    await page.locator("#select-group").click();
    await page.locator("#name-cancel").click();
    await expect(page.locator("#name-sheet")).toBeHidden();
    await expect(page.locator("#select-count")).toHaveText("2 selected"); // still selecting
    await page.locator("#select-delete").click();
    await expect(page.locator("#confirm-title")).toHaveText("Delete 2 books?");
    await page.locator("#confirm-cancel").click();
    await page.keyboard.press("Escape");
    await expect(bar(page)).toBeHidden();
    await expect(page.locator("#lib-body .tile--selected")).toHaveCount(0);
    await page.reload();
    await expect(tiles(page)).toHaveCount(2);
  });

  test("a delete while the shelf is filtered removes only what was picked", async ({ page }) => {
    await twoBooks(page);
    const search = page.locator("#lib-search-input");
    if (!(await search.isVisible())) await page.locator("#lib-search").click();
    await search.fill("old");
    await expect(tiles(page)).toHaveCount(1);
    await longPress(page, tile(page, "Old Format"));
    await expect(page.locator("#select-all")).toBeHidden(); // the one shown is already picked
    await page.locator("#select-delete").click();
    await page.locator("#confirm-ok").click();
    await search.fill("");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "The Lamplighter")).toBeVisible();
  });
});

test.describe("series page", () => {
  test("Add a volume imports straight into the series, no question asked", async ({ page }) => {
    await emberSaga(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    const chooser = page.waitForEvent("filechooser");
    await page.locator(".add-volume").click();
    await (await chooser).setFiles(fixture("basic.epub"));
    await expect(vrows(page)).toHaveCount(3);
    await expect(page.locator("#suggest-sheet")).toBeHidden();
    await page.goto("./");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "Ember Saga").locator(".tile__meta")).toHaveText("3 volumes");
  });

  test("Series details renames the series and reorders its volumes", async ({ page }) => {
    await twoBooks(page);
    await longPress(page, tile(page, "The Lamplighter"));
    await tile(page, "Old Format").locator(".tile__cover").click();
    await page.locator("#select-group").click();
    await page.locator("#name-input").fill("Two Tales");
    await page.locator("#name-confirm").click();
    await tile(page, "Two Tales").locator(".tile__cover").click();
    await expect(vrows(page).first()).toContainText("Lamplighter");

    await infoMenu(page, "Series details");
    const editor = page.locator("#editor");
    await editor.locator("input").first().fill("Tales Retold");
    // Drag the second volume above the first.
    const rows = editor.locator(".order-row");
    const from = await rows.nth(1).locator(".order-row__handle").boundingBox();
    const to = await rows.nth(0).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + 2, { steps: 8 });
    await page.mouse.up();
    await expect(rows.first()).toContainText("Old Format");
    await editor.getByRole("button", { name: /^Save$/ }).click();
    await expect(editor).toBeHidden();
    await expect(vrows(page).first()).toContainText("Old Format");

    await page.goto("./");
    await expect(tile(page, "Tales Retold")).toBeVisible();
    await tile(page, "Tales Retold").locator(".tile__cover").click();
    await expect(vrows(page).first()).toContainText("Old Format");
  });

  test("Edit details on a series sets what its page shows", async ({ page }) => {
    await emberSaga(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await infoMenu(page, "Edit details");
    const editor = page.locator("#editor");
    await editor.locator("input").nth(1).fill("Someone Else"); // Author
    await editor.getByRole("button", { name: /^Save$/ }).click();
    await expect(page.locator("#info-screen")).toContainText("Someone Else");
    await page.reload();
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await expect(page.locator("#info-screen")).toContainText("Someone Else");
  });
});

test.describe("volume sheet", () => {
  test("a volume is marked read from its sheet", async ({ page }) => {
    await emberSaga(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await longPress(page, vrows(page).first());
    await page.locator("#volume-card .text-btn", { hasText: "Mark as read" }).click();
    await expect(vrows(page).first()).toContainText("finished");
    await expect(vrows(page).nth(1)).toContainText("not started");
  });

  test("Edit details on a volume renames that volume only", async ({ page }) => {
    await emberSaga(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await longPress(page, vrows(page).first());
    await page.locator("#volume-card .text-btn", { hasText: "Edit details" }).click();
    const editor = page.locator("#editor");
    await editor.locator("input").first().fill("Ember Saga Vol. 1: The Spark");
    await editor.getByRole("button", { name: /^Save$/ }).click();
    await expect(editor).toBeHidden();
    await expect(vrows(page).first()).toContainText("The Spark");
    await expect(vrows(page).nth(1)).not.toContainText("The Spark");
    await page.reload();
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await expect(vrows(page).first()).toContainText("The Spark");
  });

  test("Delete asks first, then the series has one volume fewer", async ({ page }) => {
    await emberSaga(page, true);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await longPress(page, vrows(page).last());
    await page.locator("#volume-card .text-btn--danger", { hasText: "Delete" }).click();
    await expect(page.locator("#confirm-title")).toHaveText("Delete this volume?");
    await page.locator("#confirm-ok").click();
    await expect(vrows(page)).toHaveCount(2);
    await page.goto("./");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "Ember Saga").locator(".tile__meta")).toHaveText("2 volumes");
  });

  test("removing one of two volumes leaves two books, both kept", async ({ page }) => {
    await emberSaga(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await longPress(page, vrows(page).last());
    await page.locator("#volume-card .text-btn", { hasText: "Remove from series" }).click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
    await expect(seriesTiles(page)).toHaveCount(0);
    await expect(bookTitles(page)).toHaveCount(2);
    await page.reload();
    await expect(bookTitles(page)).toHaveCount(2);
  });

  test("a removed volume goes back with Add to series", async ({ page }) => {
    await emberSaga(page, true);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await longPress(page, vrows(page).last());
    await page.locator("#volume-card .text-btn", { hasText: "Remove from series" }).click();
    await expect(vrows(page)).toHaveCount(2);
    await page.goto("./");
    await bookTitles(page).first().click();
    await infoMenu(page, "Add to series");
    await page.locator(".action-item", { hasText: "Add to “Ember Saga”" }).click();
    // Saved once it lands on the series' page with the book back in its
    // volumes; reloading before then can cut the save short.
    await expect(vrows(page)).toHaveCount(3);
    await page.goto("./");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "Ember Saga").locator(".tile__meta")).toHaveText("3 volumes");
  });
});

test.describe("book", () => {
  test("cancelling a delete keeps the book", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await infoMenu(page, "Delete book");
    await page.locator("#confirm-cancel").click();
    await expect(page.locator("#info-screen")).toBeVisible();
    await page.goto("./");
    await expect(tile(page, "The Lamplighter")).toBeVisible();
  });
});

// Replace file — a newer copy of the same book (more chapters, fixed text)
// takes the old one's place: still one book, its read chapters still read.
test.describe("replace file", () => {
  test("a series volume takes a longer copy and keeps its read chapters", async ({ page }) => {
    await emberSaga(page);
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await longPress(page, vrows(page).first());
    await page.locator("#volume-card .text-btn", { hasText: "Mark as read" }).click();
    await expect(vrows(page).first()).toContainText("finished");

    await longPress(page, vrows(page).first());
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#volume-card .text-btn", { hasText: "Replace file…" }).click();
    await (await chooser).setFiles(fixture("vol1-longer.epub"));
    await expect(page.locator("#confirm-title")).toHaveText("Replace the file?");
    await expect(page.locator("#confirm-body")).toHaveText(
      "“vol1-longer.epub” has 4 chapters; this book has 3 chapters. Your place and read chapters are kept."
    );
    await page.locator("#confirm-ok").click();

    // Chapters 1–3 stay read; the new fourth isn't, so the volume is 75 %, not finished.
    await expect(vrows(page).first()).toContainText("75 %");
    await page.goto("./");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "Ember Saga").locator(".tile__meta")).toHaveText("2 volumes");
    await tile(page, "Ember Saga").locator(".tile__cover").click();
    await expect(vrows(page).first()).toContainText("75 %");
    await expect(vrows(page)).toHaveCount(2);
  });

  test("a book's menu replaces its file; cancelling keeps the old one", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    await infoMenu(page, "Mark book as read");
    await expect(page.locator(".info-actions__continue")).toHaveText("Read again");

    // Cancelled: nothing changes.
    let chooser = page.waitForEvent("filechooser");
    await infoMenu(page, "Replace file…");
    await (await chooser).setFiles(fixture("basic-longer.epub"));
    await page.locator("#confirm-cancel").click();
    await expect(page.locator(".info-actions__continue")).toHaveText("Read again");

    chooser = page.waitForEvent("filechooser");
    await infoMenu(page, "Replace file…");
    await (await chooser).setFiles(fixture("basic-longer.epub"));
    await page.locator("#confirm-ok").click();
    await expect(page.locator(".info-actions__continue")).not.toHaveText("Read again");

    await page.goto("./");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "The Lamplighter").locator(".tile__meta")).toHaveText("4 chapters");
    await expect(tile(page, "The Lamplighter").locator(".pbar__fill")).toHaveAttribute(
      "style",
      /width:\s*75%/
    );
  });

  test("a PDF can't replace an .epub", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await tile(page, "The Lamplighter").locator(".tile__cover").click();
    const chooser = page.waitForEvent("filechooser");
    await infoMenu(page, "Replace file…");
    await (await chooser).setFiles(fixture("text.pdf"));
    await expect(page.locator("#confirm-title")).toHaveText("Can't replace with that file");
    await page.locator("#confirm-ok").click();
    await page.goto("./");
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, "The Lamplighter").locator(".tile__meta")).toHaveText("3 chapters");
  });
});
