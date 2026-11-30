// Books handed over by another app: the phone's "Open with" (manifest
// file_handlers → window.launchQueue) and its Share sheet (manifest
// share_target → a POST the service worker turns into ./?shared=1). Either way
// the book is imported and opened in the reader, and a file that is already on
// the shelf reopens instead of being imported twice.
import { readFileSync } from "node:fs";
import { test, expect, fixture, tiles, chapterTitle } from "./helpers.js";

const b64 = (name) => readFileSync(fixture(name)).toString("base64");

test.describe("Open with", () => {
  // Chromium only fills launchQueue for an installed app opened on a file, so
  // stand in for it: keep the consumer the app sets, and hand it files here.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // Chromium has a real (read-only) launchQueue: shadow it on the window.
      Object.defineProperty(window, "launchQueue", {
        value: { setConsumer: (fn) => (window.__launch = fn) },
      });
    });
  });

  const launch = (page, name, data, type = "") =>
    page.evaluate(
      async ({ name, data, type }) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const file = new File([bytes], name, { type });
        await window.__launch({ files: [{ getFile: async () => file }] });
      },
      { name, data, type }
    );

  test("opens the file in the reader, and reopens it rather than importing it again", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator("#library")).toBeVisible();
    await expect.poll(() => page.evaluate(() => typeof window.__launch)).toBe("function");

    await launch(page, "basic.epub", b64("basic.epub"), "application/epub+zip");
    await expect(page.locator("#app")).toHaveAttribute("data-route", "reader");
    await expect(chapterTitle(page)).toHaveText("Chapter 1");

    // Back to a fresh library, then the same file comes in again.
    await page.goto("./");
    await expect(tiles(page)).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => typeof window.__launch)).toBe("function");
    await launch(page, "basic.epub", b64("basic.epub"), "application/epub+zip");
    await expect(page.locator("#app")).toHaveAttribute("data-route", "reader");
    await expect(chapterTitle(page)).toHaveText("Chapter 1");
    await page.goto("./");
    await expect(page.locator("#library")).toBeVisible();
    await expect(tiles(page)).toHaveCount(1);
  });

  test("takes a file with a bare name and a generic type by its first bytes", async ({ page }) => {
    await page.goto("./");
    await expect.poll(() => page.evaluate(() => typeof window.__launch)).toBe("function");
    await launch(page, "download", b64("basic.epub"), "application/octet-stream");
    await expect(page.locator("#app")).toHaveAttribute("data-route", "reader");
    await expect(chapterTitle(page)).toHaveText("Chapter 1");
  });

  test("Back from a PDF opened this way goes to its page, then home — not out of the app", async ({
    page,
  }) => {
    await page.goto("./");
    await expect.poll(() => page.evaluate(() => typeof window.__launch)).toBe("function");
    await launch(page, "text.pdf", b64("text.pdf"), "application/pdf");
    await expect(page.locator("#app")).toHaveAttribute("data-route", "reader");
    await expect(page.locator("#viewer .pdf-page canvas").first()).toBeVisible({ timeout: 20_000 });

    await page.goBack();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "info");
    await page.goBack();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
    await expect(tiles(page)).toHaveCount(1);
  });
});

test.describe("Share", () => {
  test.use({ serviceWorkers: "allow" });

  test("a shared book is caught by the service worker and opens in the reader", async ({ page }) => {
    await page.goto("./");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    // What the phone does on a Share: a multipart POST to the share_target action.
    await page.evaluate(() => {
      const form = document.createElement("form");
      form.method = "POST";
      form.enctype = "multipart/form-data";
      form.action = "share-target";
      form.innerHTML = '<input type="file" name="books" id="share-input">';
      document.body.append(form);
    });
    await page.setInputFiles("#share-input", fixture("text.pdf"));
    await page.evaluate(() => document.querySelector("#share-input").form.submit());

    await expect(page.locator("#app")).toHaveAttribute("data-route", "reader");
    await expect(page.locator("#viewer .pdf-page canvas").first()).toBeVisible({ timeout: 20_000 });
    expect(new URL(page.url()).search).toBe("");

    // The parked copy is gone: a reload doesn't import it again.
    await page.reload();
    await page.goto("./");
    await expect(page.locator("#library")).toBeVisible();
    await expect(tiles(page)).toHaveCount(1);
  });
});
