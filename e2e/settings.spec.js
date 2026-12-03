// The reading settings: the Settings screen (from the Library), its live
// preview, and the settings reaching the chapters of a real book.
import {
  test,
  expect,
  openApp,
  importBook,
  chapter,
  startReading,
  leaveReader,
  openDrawer,
} from "./helpers.js";

const preview = (page) => page.frameLocator(".set-preview__frame");
const bodyStyle = (frame, prop) => frame.locator("body").evaluate((b, p) => getComputedStyle(b)[p], prop);

/** The text size the reader uses at this window width (reader-theme.css). */
const baseSize = (page) => page.evaluate(() => (matchMedia("(min-width: 768px)").matches ? 20 : 18.5));

async function openSettings(page) {
  await page.locator("#lib-settings").click();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "settings");
  await expect(preview(page).locator("#webnovel-theme")).toHaveCount(1);
}

test.describe("settings", () => {
  test("opens from the Library; Back returns there", async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    // The preview is the reader's page: its theme, at the reader's size, and
    // nothing of the settings' own at the defaults.
    await expect(preview(page).locator("h2")).toHaveText("Chapter 1");
    expect(await bodyStyle(preview(page), "fontSize")).toBe(`${await baseSize(page)}px`);
    expect(await bodyStyle(preview(page), "backgroundColor")).toBe("rgb(31, 33, 41)");
    await expect(page.locator(".set-reset")).toHaveText("Reset Books to Ream defaults");
    await expect(page.locator(".set-reset")).toBeDisabled();
    await page.goBack();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
    await openSettings(page);
    await page.locator(".set-bar [aria-label='Back']").click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
  });

  test("theme and size reach the book; reset brings today's look back", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    const base = await baseSize(page);

    // Change the theme and the size: the preview follows at once.
    await openSettings(page);
    await page.locator(".set-theme[aria-label='Sepia']").click();
    await page.getByRole("button", { name: "Larger text" }).click();
    await page.getByRole("button", { name: "Larger text" }).click();
    await expect(page.locator(".set-stepper__val")).toHaveText("120 %");
    await expect.poll(() => bodyStyle(preview(page), "backgroundColor")).toBe("rgb(243, 232, 212)");
    await expect
      .poll(() => bodyStyle(preview(page), "fontSize"))
      .toBe(`${Math.round(base * 1.2 * 100) / 100}px`);
    await expect(page.locator(".set-reset")).toBeEnabled();

    // The book reads in them, chrome included.
    await page.goBack();
    await startReading(page, "The Lamplighter");
    const ch = chapter(page);
    await expect(ch.locator("p").first()).toBeVisible();
    await expect(ch.locator("#ream-reader-prefs")).toHaveCount(1);
    await expect.poll(() => bodyStyle(ch, "backgroundColor")).toBe("rgb(243, 232, 212)");
    expect(await bodyStyle(ch, "fontSize")).toBe(`${Math.round(base * 1.2 * 100) / 100}px`);
    expect(
      await ch
        .locator("p")
        .first()
        .evaluate((p) => getComputedStyle(p).color)
    ).toBe("rgb(69, 56, 42)");
    await expect(page.locator("html")).toHaveAttribute("data-reader-theme", "sepia");

    // Every other screen stays dark.
    await leaveReader(page);
    await expect(page.locator("html")).not.toHaveAttribute("data-reader-theme", /.+/);

    // Reset: the defaults add nothing at all to the chapter.
    await openSettings(page);
    // It asks first; Cancel keeps everything.
    await page.locator(".set-reset").click();
    await expect(page.locator("#confirm-title")).toHaveText("Reset Books settings?");
    await page.locator("#confirm-cancel").click();
    await expect(page.locator(".set-stepper__val")).toHaveText("120 %");
    await page.locator(".set-reset").click();
    await page.locator("#confirm-ok").click();
    await expect(page.locator(".set-theme[aria-label='Dark']")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".set-stepper__val")).toHaveText("100 %");
    await expect(page.locator(".set-reset")).toBeDisabled();
    await expect.poll(() => bodyStyle(preview(page), "backgroundColor")).toBe("rgb(31, 33, 41)");
    await page.goBack();
    await startReading(page, "The Lamplighter");
    await expect(chapter(page).locator("p").first()).toBeVisible();
    await expect(chapter(page).locator("#webnovel-theme")).toHaveCount(1);
    await expect(chapter(page).locator("#ream-reader-prefs")).toHaveCount(0);
    expect(await bodyStyle(chapter(page), "backgroundColor")).toBe("rgb(31, 33, 41)");
    expect(await bodyStyle(chapter(page), "fontSize")).toBe(`${base}px`);
    await expect(page.locator("html")).not.toHaveAttribute("data-reader-theme", /.+/);
  });

  test("typeface, page and the book's own formatting", async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    const p = preview(page).locator("p").first();

    // Noto Serif has no light cut: Light can't be picked, Regular is what shows.
    await expect(page.locator("[data-key='weight:light']")).toBeDisabled();
    await expect(page.locator("[data-key='weight:regular']")).toHaveAttribute("aria-checked", "true");

    // The device's own face.
    await page.locator(".set-font[aria-label='System']").click();
    await expect.poll(() => p.evaluate((e) => getComputedStyle(e).fontFamily)).toContain("system-ui");

    await page.locator(".set-font[aria-label='Literata']").click();
    await expect.poll(() => p.evaluate((e) => getComputedStyle(e).fontFamily)).toContain("Literata");
    // Literata has one, and the default Light is back.
    await expect(page.locator("[data-key='weight:light']")).toHaveAttribute("aria-checked", "true");
    await page.getByRole("radio", { name: "Indented" }).click();
    await expect
      .poll(() =>
        preview(page)
          .locator("p")
          .nth(1)
          .evaluate((e) => getComputedStyle(e).textIndent)
      )
      .not.toBe("0px");
    await page.getByRole("switch", { name: "Justify" }).click();
    await expect.poll(() => p.evaluate((e) => getComputedStyle(e).textAlign)).toBe("justify");

    // Keeping the book's formatting hands typeface, alignment and indents back
    // to the book, and those controls step aside.
    await page.getByRole("switch", { name: /Keep the book/ }).click();
    await expect.poll(() => p.evaluate((e) => getComputedStyle(e).textAlign)).not.toBe("justify");
    await expect.poll(() => p.evaluate((e) => getComputedStyle(e).fontFamily)).not.toContain("Literata");
    await expect(page.locator(".set-font[aria-label='Literata']")).toBeDisabled();
    await expect(page.getByRole("switch", { name: "Justify" })).toBeDisabled();
  });

  test("PDF page colours and the drawer's Dark pages are one setting", async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    await page.getByRole("tab", { name: "PDF" }).click();
    await page.getByRole("radio", { name: "In the theme’s colours" }).click();
    await page.goBack();
    await importBook(page, "text.pdf", "Printed Matter");
    await startReading(page, "Printed Matter");
    await expect(page.locator("#viewer .pdf-container")).toHaveClass(/pdf-dark/);
    // The drawer row shows it on, and turning it off there shows in Settings.
    await openDrawer(page);
    const row = page.locator(".pdf-row__line");
    await expect(row).toHaveAttribute("aria-checked", "true");
    await row.click();
    await expect(row).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("#viewer .pdf-container")).not.toHaveClass(/pdf-dark/);
    await leaveReader(page);
    await openSettings(page);
    // The PDF tab is still the one open (kept for the session).
    await expect(page.getByRole("tab", { name: "PDF" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("radio", { name: "As printed" })).toHaveAttribute("aria-checked", "true");
  });
});

// ---- Tabs, the PDF page view, Reset ----------------------------------------
const tab = (page, name) => page.getByRole("tab", { name });
const pdfPreview = (page) => page.locator(".set-preview--pdf");
const box = (loc) => loc.evaluate((e) => e.getBoundingClientRect().toJSON());

/** The PDF pages on screen (the reader's, or the Settings preview's). */
function pdfPages(page, scope) {
  const at = (n) => page.locator(`${scope} .pdf-page[data-page="${n}"]`);
  return {
    at,
    /** Height / width of page n's box. */
    shape: async (n) => {
      const b = await box(at(n));
      return b.height / b.width;
    },
    /** The space between pages n and n + 1. */
    gap: async (n) => (await box(at(n + 1))).top - (await box(at(n))).bottom,
    container: page.locator(`${scope} .pdf-container`),
  };
}

/**
 * Where the top of the reader's screen is: the page there and how far down the
 * WHOLE page (its sheet — the page untrimmed), measured from the screen itself.
 */
const readerSpot = (page) =>
  page.evaluate(() => {
    const c = document.querySelector("#viewer .pdf-container");
    const top = c.getBoundingClientRect().top;
    for (const p of c.querySelectorAll(".pdf-page")) {
      const r = p.getBoundingClientRect();
      if (r.bottom > top + 1) {
        const s = p.querySelector(".pdf-sheet").getBoundingClientRect();
        return { page: Number(p.dataset.page), frac: (top - s.top) / s.height };
      }
    }
    return null;
  });

async function openPdf(page) {
  await startReading(page, "Long Pages");
  await expect(page.locator("#viewer .pdf-page canvas").first()).toBeVisible({ timeout: 20_000 });
}

test.describe("settings tabs", () => {
  test("Books, PDF, General and Storage each show their own list and preview", async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    // A fresh session opens on Books.
    await expect(tab(page, "Books")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "set-tab-books");
    await expect(page.locator(".set-preview--books")).toBeVisible();
    await expect(pdfPreview(page)).toBeHidden();
    await expect(page.locator(".set-theme[aria-label='Sepia']")).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "Keep the screen awake" })).toHaveCount(0);

    // PDF: its settings, and a real PDF drawn by the reader's renderer — two
    // pages, the boundary between them in view.
    await tab(page, "PDF").click();
    await expect(page.locator(".set-preview--books")).toBeHidden();
    await expect(pdfPreview(page)).toBeVisible();
    await expect(pdfPreview(page).locator(".pdf-page")).toHaveCount(2);
    await expect(pdfPreview(page).locator(".pdf-page canvas").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("switch", { name: /Trim margins/ })).toBeVisible();
    await expect(page.locator(".set-theme")).toHaveCount(0);
    // The theme line shows only while the pages take the theme's colours.
    await expect(page.locator(".set-themeline")).toHaveCount(0);
    await page.getByRole("radio", { name: "In the theme’s colours" }).click();
    await expect(page.locator(".set-themeline")).toHaveText("Theme · Dark");
    await page.getByRole("button", { name: /Change the theme/ }).click();
    await expect(tab(page, "Books")).toHaveAttribute("aria-selected", "true");

    // General: keep-awake, the list on its own.
    await tab(page, "General").click();
    await expect(page.getByRole("radiogroup", { name: "Keep the screen awake" })).toBeVisible();
    await expect(page.locator(".set-preview--books")).toBeHidden();
    await expect(pdfPreview(page)).toBeHidden();
    await expect(page.getByRole("switch", { name: /Text selection/ })).toBeVisible();
    // The reading stats are in beta: a switch, off until asked for.
    const stats = page.getByRole("switch", { name: /Show reading stats/ });
    await expect(stats).toHaveAttribute("aria-checked", "false");
    await expect(stats.locator(".set-tag")).toHaveText("Beta");
    // Developer mode: off by default.
    await expect(page.getByRole("switch", { name: /Developer mode/ })).toHaveAttribute(
      "aria-checked",
      "false"
    );
    await expect(page.locator(".set-storage")).toHaveCount(0);

    // Storage: the list on its own, and no settings to reset.
    await tab(page, "Storage").click();
    await expect(page.locator(".set-storage")).toBeVisible();
    await expect(page.locator(".set-preview--books")).toBeHidden();
    await expect(pdfPreview(page)).toBeHidden();
    await expect(page.locator(".set-reset")).toHaveCount(0);

    // The arrow keys walk the tabs.
    await tab(page, "Storage").focus();
    await page.keyboard.press("ArrowRight");
    await expect(tab(page, "Books")).toHaveAttribute("aria-selected", "true");
    await expect(tab(page, "Books")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(tab(page, "PDF")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(tab(page, "Storage")).toHaveAttribute("aria-selected", "true");
    await expect(tab(page, "Books")).toHaveAttribute("tabindex", "-1");

    // The last tab is kept for the session.
    await page.goBack();
    await openSettings(page);
    await expect(tab(page, "Storage")).toHaveAttribute("aria-selected", "true");
  });

  test("the PDF preview follows every PDF setting", async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    await tab(page, "PDF").click();
    const pv = pdfPages(page, ".set-preview--pdf");
    await expect(pv.at(2).locator("canvas")).toBeVisible({ timeout: 20_000 });
    // Ream's defaults: the margins trimmed (a page of another shape than the
    // sheet), pages as printed, the original gap.
    await expect(page.getByRole("switch", { name: /Trim margins/ })).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => pv.shape(1)).not.toBeCloseTo(648 / 432, 1);
    expect(await pv.gap(1)).toBeCloseTo(10, 0);
    await expect(pv.container).not.toHaveClass(/pdf-dark/);

    await page.getByRole("radio", { name: "In the theme’s colours" }).click();
    await expect(pv.container).toHaveClass(/pdf-dark/);
    // Untrimmed, the whole sheet: the page's printed shape.
    await page.getByRole("switch", { name: /Trim margins/ }).click();
    await expect.poll(() => pv.shape(1)).toBeCloseTo(648 / 432, 1);
    await page.getByRole("radio", { name: "Large" }).click();
    await expect.poll(() => pv.gap(1)).toBeCloseTo(28, 0);
    await page.getByRole("radio", { name: "None" }).click();
    await expect.poll(() => pv.gap(1)).toBeCloseTo(0, 0);
    // Fit page: the whole page fits the preview's height.
    await page.getByRole("radio", { name: "Fit page" }).click();
    await expect
      .poll(async () => (await box(pv.at(1))).height <= (await box(pv.container)).height + 1)
      .toBe(true);
  });

  test("the PDF settings reach an open PDF, which keeps its place", async ({ page }) => {
    await openApp(page);
    await importBook(page, "pages.pdf", "Long Pages");
    await openPdf(page);
    const pdf = pdfPages(page, "#viewer");
    const printed = 792 / 612;
    // Trimmed by default: not the sheet's shape.
    await expect.poll(() => pdf.shape(1)).not.toBeCloseTo(printed, 2);
    expect(await pdf.gap(1)).toBeCloseTo(10, 0);
    // The links and anything else over the page sit on its whole sheet,
    // shifted by the trim.
    const sheet = await box(pdf.at(3).locator(".pdf-sheet"));
    const shown = await box(pdf.at(3));
    expect(sheet.width).toBeGreaterThan(shown.width + 10);
    expect(sheet.left).toBeLessThan(shown.left);

    // Read to halfway down page 3.
    await page.evaluate(() => {
      const c = document.querySelector("#viewer .pdf-container");
      const p = c.querySelector('.pdf-page[data-page="3"]');
      c.scrollTop = p.offsetTop + p.offsetHeight / 2;
    });
    await expect.poll(async () => (await readerSpot(page))?.page).toBe(3);
    const was = await readerSpot(page);
    await page.waitForTimeout(600); // the spot is saved

    // The whole sheet, and more space between the pages.
    await leaveReader(page);
    await openSettings(page);
    await tab(page, "PDF").click();
    await page.getByRole("switch", { name: /Trim margins/ }).click();
    await page.getByRole("radio", { name: "Large" }).click();
    await page.goBack();
    await openPdf(page);
    await expect.poll(() => pdf.shape(1)).toBeCloseTo(printed, 2);
    expect(await pdf.gap(1)).toBeCloseTo(28, 0);
    // The same line of the same page is at the top of the screen.
    await expect.poll(async () => (await readerSpot(page))?.page).toBe(3);
    expect((await readerSpot(page)).frac).toBeCloseTo(was.frac, 2);

    // Fit page: the whole page fits the screen's height.
    await page.waitForTimeout(600);
    await leaveReader(page);
    await openSettings(page);
    await page.getByRole("radio", { name: "Fit page" }).click();
    await page.goBack();
    await openPdf(page);
    const screen = await box(pdf.container);
    await expect.poll(async () => (await box(pdf.at(1))).height).toBeLessThanOrEqual(screen.height + 1);
    await expect.poll(async () => (await readerSpot(page))?.page).toBe(3);
    expect((await readerSpot(page)).frac).toBeCloseTo(was.frac, 2);

    // And the colour switch in the drawer redraws without moving the page.
    const top = await pdf.container.evaluate((c) => c.scrollTop);
    await openDrawer(page);
    await page.locator(".pdf-row__line").click();
    await expect(pdf.container).toHaveClass(/pdf-dark/);
    expect(await pdf.container.evaluate((c) => c.scrollTop)).toBe(top);
  });

  test("each tab resets itself; General resets them all", async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    await page.locator(".set-theme[aria-label='Sepia']").click();
    await tab(page, "PDF").click();
    await page.getByRole("radio", { name: "In the theme’s colours" }).click();
    await page.getByRole("switch", { name: /Trim margins/ }).click();
    await page.getByRole("radio", { name: "Fit page" }).click();
    await page.getByRole("radio", { name: "None" }).click();
    await tab(page, "General").click();
    await page.getByRole("radio", { name: "10 min" }).click();
    await page.getByRole("switch", { name: /Text selection/ }).click();
    await expect(page.getByRole("switch", { name: /Text selection/ })).toHaveAttribute(
      "aria-checked",
      "false"
    );
    await page.getByRole("switch", { name: /Show reading stats/ }).click();
    await expect(page.getByRole("switch", { name: /Show reading stats/ })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    await page.getByRole("switch", { name: /Developer mode/ }).click();
    await expect(page.getByRole("switch", { name: /Developer mode/ })).toHaveAttribute(
      "aria-checked",
      "true"
    );

    // PDF's reset touches the PDF tab only.
    await tab(page, "PDF").click();
    await expect(page.locator(".set-reset")).toHaveText("Reset PDF to Ream defaults");
    await page.locator(".set-reset").click();
    await expect(page.locator("#confirm-title")).toHaveText("Reset PDF settings?");
    await page.locator("#confirm-ok").click();
    await expect(page.getByRole("radio", { name: "As printed" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("switch", { name: /Trim margins/ })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "Fit width" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "Small" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".set-reset")).toBeDisabled();
    await tab(page, "Books").click();
    await expect(page.locator(".set-theme[aria-label='Sepia']")).toHaveAttribute("aria-checked", "true");

    // General's resets everything.
    await tab(page, "General").click();
    await expect(page.locator(".set-reset")).toHaveText("Reset all settings to Ream defaults");
    await page.locator(".set-reset").click();
    await expect(page.locator("#confirm-title")).toHaveText("Reset all settings?");
    await page.locator("#confirm-ok").click();
    await expect(page.getByRole("radio", { name: "5 min" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("switch", { name: /Text selection/ })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    await expect(page.getByRole("switch", { name: /Show reading stats/ })).toHaveAttribute(
      "aria-checked",
      "false"
    );
    await expect(page.getByRole("switch", { name: /Developer mode/ })).toHaveAttribute(
      "aria-checked",
      "false"
    );
    await expect(page.locator(".set-reset")).toBeDisabled();
    await tab(page, "Books").click();
    await expect(page.locator(".set-theme[aria-label='Dark']")).toHaveAttribute("aria-checked", "true");
    // Nothing is left stored: the defaults are today's behaviour.
    const stored = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open("webnovel-reader");
          req.onsuccess = () => {
            const get = req.result.transaction("kv").objectStore("kv").get("ui");
            get.onsuccess = () => resolve(get.result);
          };
        })
    );
    for (const k of ["readerPrefs", "pdfPages", "pdfView", "keepAwake", "textSelect", "stats", "dev"])
      expect(stored?.[k]).toBeUndefined();
  });
});

test.describe("storage", () => {
  // The browser decides persistence by itself (headless Chromium varies), so
  // it is pinned: not persistent, and granted from the `grantAt`-th request on
  // (the app's own silent request at boot is the first; never, by default —
  // a plain number, as Infinity doesn't survive the trip into the page).
  const pinPersistence = (page, { grantAt = 1e9 } = {}) =>
    page.addInitScript((grantAt) => {
      let on = false;
      let asked = 0;
      navigator.storage.persisted = async () => on;
      navigator.storage.persist = async () => (on = ++asked >= grantAt);
    }, grantAt);

  test("General shows what the library takes up, and the largest books", async ({ page }) => {
    // Refused at boot, granted when asked from Settings.
    await pinPersistence(page, { grantAt: 2 });
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await importBook(page, "text.pdf", "Printed Matter");
    await openSettings(page);
    await tab(page, "Storage").click();

    const used = page.locator("[data-storage='used']");
    await expect(page.locator(".set-storage")).toHaveAttribute("aria-busy", "false");
    await expect(used).toHaveText(/^\d+(\.\d)? (KB|MB|GB)$/);
    await expect(page.locator(".set-legend__item[data-group='library']")).toContainText("Library");
    await expect(page.locator(".set-meter__seg").first()).toBeVisible();

    // Every part, with what it holds: the books, and the reading done (the
    // settings changed, the progress made).
    const part = (key) => page.locator(`.set-row--part[data-part='${key}']`);
    await expect(part("epub")).toContainText("1 EPUB");
    await expect(part("pdf")).toContainText("1 PDF");
    await expect(part("epub").locator(".set-row__value")).toHaveText(/\d+(\.\d)? (KB|MB)/);
    await expect(part("details").locator(".set-row__value")).toHaveText(/\d+ KB/);
    for (const key of ["covers", "progress", "stats", "proof", "settings", "offline"])
      await expect(part(key)).toHaveCount(1);
    await expect(part("proof")).toContainText("None");
    await expect(page.locator(".set-row--group[data-group='browser']")).toContainText("Browser overhead");

    // Both books, largest first, each with its size.
    const rows = page.locator(".set-row--book");
    await expect(rows).toHaveCount(2);
    await expect(rows.locator(".set-row__value").first()).toHaveText(/\d+(\.\d)? (KB|MB)/);
    await expect(page.locator(".set-row--book", { hasText: "Printed Matter" })).toContainText("PDF");

    // Not protected yet: asking makes it so.
    const keep = page.locator(".set-row[data-key='persist']");
    await expect(keep).toContainText("Not protected from clean-up");
    await page.getByRole("button", { name: "Protect" }).click();
    await expect(keep).toContainText("Protected from clean-up");
    await expect(keep.locator(".set-badge")).toHaveText("On");

    // Storage holds no settings: nothing to reset.
    await expect(page.locator(".set-reset")).toHaveCount(0);
  });

  test("a refused request says so and can be tried again", async ({ page }) => {
    await pinPersistence(page);
    await openApp(page);
    await openSettings(page);
    await tab(page, "Storage").click();
    await expect(page.locator(".set-row--part[data-part='epub']")).toContainText("None");
    await expect(page.locator(".set-row--book")).toHaveCount(0);
    await page.getByRole("button", { name: "Protect" }).click();
    await expect(page.locator(".set-row[data-key='persist']")).toContainText("The browser declined");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});

test.describe("text selection", () => {
  const selectable = (ch) =>
    ch
      .locator("p")
      .first()
      .evaluate((p) => {
        const s = getComputedStyle(p);
        return (s.userSelect || s.webkitUserSelect) !== "none";
      });

  test("on by default; off, a book's text can't be selected — in the open chapter too", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await startReading(page, "The Lamplighter");
    const ch = chapter(page);
    await expect(ch.locator("p").first()).toBeVisible();
    expect(await selectable(ch)).toBe(true);
    await expect(ch.locator("#ream-reader-select")).toHaveCount(0);

    await leaveReader(page);
    await openSettings(page);
    await tab(page, "General").click();
    const sw = page.getByRole("switch", { name: /Text selection/ });
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await expect(page.locator(".set-reset")).toBeEnabled();

    await page.goBack();
    await startReading(page, "The Lamplighter");
    await expect(ch.locator("p").first()).toBeVisible();
    await expect.poll(() => selectable(ch)).toBe(false);

    // Back on, from Settings: the text is selectable again.
    await leaveReader(page);
    await openSettings(page);
    await page.getByRole("switch", { name: /Text selection/ }).click();
    await page.goBack();
    await startReading(page, "The Lamplighter");
    await expect(ch.locator("p").first()).toBeVisible();
    await expect.poll(() => selectable(ch)).toBe(true);
  });
});
