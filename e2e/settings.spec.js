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
    await expect(page.locator(".set-reset")).toHaveText("Reset");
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
    await expect(page.locator("#app")).toHaveAttribute("data-reader-theme", "sepia");

    // Every other screen stays dark.
    await leaveReader(page);
    await expect(page.locator("#app")).not.toHaveAttribute("data-reader-theme", /.+/);

    // Reset: the defaults add nothing at all to the chapter.
    await openSettings(page);
    await page.locator(".set-reset").click();
    await expect(page.locator(".set-theme[aria-label='Dark']")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".set-stepper__val")).toHaveText("100 %");
    // Undo, right after, brings them back; Reset again.
    await expect(page.locator(".set-reset")).toHaveText("Undo");
    await page.locator(".set-reset").click();
    await expect(page.locator(".set-theme[aria-label='Sepia']")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".set-stepper__val")).toHaveText("120 %");
    await page.locator(".set-reset").click();
    await expect(page.locator(".set-stepper__val")).toHaveText("100 %");
    await expect.poll(() => bodyStyle(preview(page), "backgroundColor")).toBe("rgb(31, 33, 41)");
    await page.goBack();
    await startReading(page, "The Lamplighter");
    await expect(chapter(page).locator("p").first()).toBeVisible();
    await expect(chapter(page).locator("#webnovel-theme")).toHaveCount(1);
    await expect(chapter(page).locator("#ream-reader-prefs")).toHaveCount(0);
    expect(await bodyStyle(chapter(page), "backgroundColor")).toBe("rgb(31, 33, 41)");
    expect(await bodyStyle(chapter(page), "fontSize")).toBe(`${base}px`);
    await expect(page.locator("#app")).not.toHaveAttribute("data-reader-theme", /.+/);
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
    await expect(page.getByRole("radio", { name: "As printed" })).toHaveAttribute("aria-checked", "true");
  });
});
