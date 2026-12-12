// Correcting the text while reading: select some words, tap Correct, type the
// fix — it shows in place of the book's text, survives a reload, and is one
// Proofreading switch away from the original.
import { test, expect, openApp, importBook, chapter, startReading, openDrawer } from "./helpers.js";

/** Select `needle` (its `nth` occurrence) inside the chapter's paragraph `index`, as a reader would. */
async function select(page, index, needle, nth = 0) {
  await chapter(page)
    .locator("p")
    .nth(index)
    .evaluate(
      (p, [needle, nth]) => {
        const walker = p.ownerDocument.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(), seen = 0; n; n = walker.nextNode()) {
          for (let at = n.data.indexOf(needle); at >= 0; at = n.data.indexOf(needle, at + 1)) {
            if (seen++ < nth) continue;
            const r = p.ownerDocument.createRange();
            r.setStart(n, at);
            r.setEnd(n, at + needle.length);
            const sel = p.ownerDocument.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            return;
          }
        }
        throw new Error(`"${needle}" not found`);
      },
      [needle, nth]
    );
}

async function correct(page, typed) {
  const chip = page.locator(".correct-chip");
  await expect(chip).toBeVisible();
  await chip.click();
  const box = page.locator(".proof-correct__input");
  await expect(box).toBeFocused();
  await box.fill(typed);
  await page.locator(".proof-sheet .proof-accept").click();
  await expect(page.locator(".proof-sheet")).toBeHidden();
}

test.describe("correcting the text", () => {
  test("a selection becomes a correction that stays", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await startReading(page, "The Lamplighter");
    const p3 = chapter(page).locator("p").nth(2);
    await expect(p3).toContainText("Chapter 1, paragraph 3. The lamplighter walked the long street");

    // A word: offered, typed, shown in place.
    await expect(page.locator(".correct-chip")).toBeHidden();
    await select(page, 2, "windows");
    await correct(page, "shutters");
    await expect(p3).toContainText("counting the shutters that glowed");

    // A word that comes up earlier in the paragraph too: the one selected changes.
    await select(page, 2, "the", 2); // "…glowed and the ones…"
    await correct(page, "all");
    await expect(p3).toContainText(
      "walked the long street at dusk, counting the shutters that glowed and all ones that stayed dark"
    );

    // Removing a word takes one of its spaces with it.
    await select(page, 2, "long");
    await correct(page, "");
    await expect(p3).toContainText("walked the street at dusk");

    // Listed like any correction, and Proofreading counts them.
    await expect(page.locator(".proof-pill")).toHaveText("✓ 3");

    // Kept on the device: a reload draws them again.
    await page.reload();
    await page.locator(".continue-card").click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "reader");
    await expect(chapter(page).locator("p").nth(2)).toContainText(
      "walked the street at dusk, counting the shutters that glowed and all ones"
    );

    // Proofreading off reads the book as it is.
    await openDrawer(page);
    await page.locator(".proof-row").click();
    await page.locator(".proof-sheet .proof-switch").first().click();
    await expect(chapter(page).locator("p").nth(2)).toContainText(
      "walked the long street at dusk, counting the windows that glowed and the ones"
    );
  });

  test("a selection on a correction opens that correction", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await startReading(page, "The Lamplighter");
    await select(page, 4, "dusk");
    await correct(page, "nightfall");
    await select(page, 4, "nightfall");
    await page.locator(".correct-chip").click();
    // Its own sheet: what it changed, and the way to undo it.
    await expect(page.locator(".proof-sheet .proof-kind")).toHaveText("Your correction");
    await expect(page.locator(".proof-sheet .proof-diff del")).toHaveText("dusk");
    await page.locator(".proof-sheet .proof-later").click(); // Undo → back to review
    await expect(chapter(page).locator("p").nth(4)).toContainText("at dusk");
  });
});
