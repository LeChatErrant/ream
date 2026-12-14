// Correcting the text while reading: with Proofreading on, select some words,
// tap the pill (a pen meanwhile), type the fix — it shows in place of the book's
// text, survives a reload, and is one Proofreading switch away from the original.
import {
  test,
  expect,
  openApp,
  importBook,
  chapter,
  chapterTitle,
  startReading,
  openDrawer,
} from "./helpers.js";
import { textKey } from "../src/lib/proof-key.js";

const pill = (page) => page.locator(".proof-pill");

/** Switch Proofreading on: import a proofreading file (an empty one, unless given) from the drawer. */
async function startProofreading(page, content = {}) {
  // The plain file input rather than the browser's own picker (Chrome on a computer).
  await page.evaluate(() => Object.defineProperty(window, "showOpenFilePicker", { value: undefined }));
  await openDrawer(page);
  await page.locator(".proof-row").click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import proofreading file…" }).click();
  const file = {
    format: "ream-proofreading",
    version: 1,
    createdAt: new Date().toISOString(),
    books: {},
    findings: [],
    decisions: {},
    ...content,
  };
  await (
    await chooser
  ).setFiles({
    name: "ream-proofreading.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(pill(page)).toBeVisible();
  await closePhoneDrawer(page);
  await expect(chapter(page).locator("p").first()).toBeVisible();
}

// The phone's drawer stays open over the text: close it (its scrim, beside
// it). The scrim is unhidden at once but only gets `show` a frame later
// (reader.js openDrawer), so wait for that rather than checking too early
// and leaving it up to swallow the next tap.
async function closePhoneDrawer(page) {
  const scrim = page.locator("#scrim");
  if (await scrim.isVisible()) {
    await expect(scrim).toHaveClass(/\bshow\b/);
    await scrim.click({ position: { x: 400, y: 400 } });
  }
  await expect(scrim).toBeHidden();
}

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
  await expect(pill(page)).toHaveAccessibleName("Correct the selected text");
  await pill(page).click();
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
    await startProofreading(page);
    const p3 = chapter(page).locator("p").nth(2);
    await expect(p3).toContainText("Chapter 1, paragraph 3. The lamplighter walked the long street");

    // A word: offered, typed, shown in place.
    await expect(pill(page)).not.toHaveClass(/proof-pill--correct/);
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
    await expect(pill(page)).toHaveText("✓ 3");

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
    await startProofreading(page);
    await select(page, 4, "dusk");
    await correct(page, "nightfall");
    await select(page, 4, "nightfall");
    await pill(page).click();
    // Its own sheet: what it changed, and the way to undo it.
    await expect(page.locator(".proof-sheet .proof-kind")).toHaveText("Manual correction");
    await expect(page.locator(".proof-sheet .proof-diff del")).toHaveText("dusk");
    await page.locator(".proof-sheet .proof-later").click(); // Undo → back to review
    await expect(chapter(page).locator("p").nth(4)).toContainText("at dusk");
  });

  test("the pen comes and goes with the selection, at once", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await startReading(page, "The Lamplighter");
    await startProofreading(page);
    const unselect = () =>
      chapter(page)
        .locator("body")
        .evaluate((b) => b.ownerDocument.getSelection().removeAllRanges());
    const isPen = () => pill(page).evaluate((n) => n.classList.contains("proof-pill--correct"));
    await select(page, 2, "windows");
    await expect(pill(page)).toHaveClass(/proof-pill--correct/);
    // Unselected: the pill is itself again without waiting.
    await unselect();
    await page.waitForTimeout(100);
    expect(await isPen()).toBe(false);

    // A phone may clear the selection on the tap itself: the press decides.
    await select(page, 2, "windows");
    await expect(pill(page)).toHaveClass(/proof-pill--correct/);
    await pill(page).dispatchEvent("pointerdown", { isPrimary: true });
    await unselect();
    await page.waitForTimeout(100);
    await pill(page).dispatchEvent("click");
    await expect(page.locator(".proof-correct__input")).toHaveValue("windows");
  });

  test("with Proofreading off, a selection is just a selection", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await startReading(page, "The Lamplighter");
    await select(page, 2, "windows");
    await page.waitForTimeout(500);
    await expect(pill(page)).toBeHidden();
  });
});

test.describe("a corrected chapter title", () => {
  test("names the chapter everywhere, not only in its heading", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await startReading(page, "The Lamplighter");
    await startProofreading(page, {
      books: { basic: "The Lamplighter" },
      findings: [
        {
          id: "title-2",
          book: "basic",
          href: "OEBPS/ch2.xhtml",
          op: "title",
          kind: "title",
          original: "Chapter 2",
          replacement: "Chapter 2: The Long Street",
          titleKey: textKey("Chapter 2"),
          check: {},
        },
      ],
      decisions: { "title-2": { status: "accepted", at: new Date().toISOString() } },
    });

    // Chapter 1's next-chapter card, already drawn before the file came in.
    await expect(chapter(page).locator(".cn-card__title")).toHaveText("The Long Street");
    await openDrawer(page);
    await expect(page.locator(".toc-item__label").nth(1)).toHaveText("Chapter 2: The Long Street");
    await closePhoneDrawer(page);

    // Chapter 2 itself: its heading and the top bar.
    await chapter(page).locator(".cn-card").click();
    await expect(chapter(page).locator("h1")).toHaveText("Chapter 2: The Long Street");
    await expect(chapterTitle(page)).toHaveText("Chapter 2: The Long Street");

    // Proofreading off: the epub's own names again.
    await openDrawer(page);
    await page.locator(".proof-row").click();
    await page.locator(".proof-sheet .proof-switch").first().click();
    await expect(chapterTitle(page)).toHaveText("Chapter 2");
    await expect(page.locator(".toc-item__label").nth(1)).toHaveText("Chapter 2");
  });
});
