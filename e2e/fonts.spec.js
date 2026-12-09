// Every typeface the reading settings offer must be drawn from the app's own
// font files — never quietly swapped for whatever the device has. The CSS can
// ask for a face the device lacks (the default once asked for Georgia, which
// Android doesn't have, so Android readers got Noto Serif under Georgia's
// name), so this asks Chromium which font it actually drew the text with.
import { test, expect, openApp, importBook, importBooks, startReading, chapter } from "./helpers.js";

// Setting → the face that must draw the body text, bundled (true) or the
// device's own (false: System, by design).
const EXPECTED = {
  default: { family: /^Noto Serif$/, bundled: true },
  noto: { family: /^Noto Serif$/, bundled: true },
  spectral: { family: /^Spectral/, bundled: true },
  merriweather: { family: /^Merriweather/, bundled: true },
  literata: { family: /^Literata/, bundled: true },
  inter: { family: /^Inter/, bundled: true },
  legible: { family: /^Atkinson Hyperlegible Next/, bundled: true },
  system: { bundled: false },
};

test.skip(
  ({ browserName }) => browserName !== "chromium",
  "reads the drawn font through Chromium's DevTools protocol"
);

/** Store a reading-settings typeface the way the Settings screen does (ui.readerPrefs). */
async function setFont(page, font) {
  await page.evaluate(
    (font) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("webnovel-reader");
        req.onsuccess = () => {
          const t = req.result.transaction("kv", "readwrite");
          const os = t.objectStore("kv");
          const get = os.get("ui");
          get.onsuccess = () => {
            const ui = get.result || {};
            os.put({ ...ui, readerPrefs: { ...(ui.readerPrefs || {}), font } }, "ui");
          };
          t.oncomplete = () => resolve();
          t.onerror = () => reject(t.error);
        };
      }),
    font
  );
}

/** The fonts Chromium used to draw the first `tag` element that contains `text`. */
async function drawnFonts(page, text, tag = "p") {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const find = (n) => {
    if (n.localName === tag && n.children?.some((c) => c.nodeValue?.includes(text))) return n;
    for (const c of [...(n.children || []), ...(n.contentDocument ? [n.contentDocument] : [])]) {
      const hit = find(c);
      if (hit) return hit;
    }
    return null;
  };
  const p = find(root);
  expect(p, `a <${tag}> containing "${text}"`).not.toBeNull();
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId: p.nodeId });
  await cdp.detach();
  return fonts; // [{ familyName, isCustomFont, glyphCount }]
}

test.describe("typefaces", () => {
  for (const [font, want] of Object.entries(EXPECTED)) {
    test(`${font}: the text is drawn with ${want.bundled ? "its bundled face" : "the device's own face"}`, async ({
      page,
    }) => {
      await openApp(page);
      await importBook(page, "basic.epub", "The Lamplighter");
      if (font !== "default") {
        await setFont(page, font);
        await page.reload();
      }
      await startReading(page, "The Lamplighter");
      await expect(chapter(page).locator("p").first()).toContainText("paragraph 1.");
      // Faces load per chapter document: wait for the final one.
      await expect
        .poll(async () => {
          const fonts = await drawnFonts(page, "Chapter 1, paragraph 1.");
          return fonts.map((f) => ({ name: f.familyName, bundled: f.isCustomFont }));
        })
        .toEqual([
          {
            name: want.family ? expect.stringMatching(want.family) : expect.any(String),
            bundled: want.bundled,
          },
        ]);
    });
  }

  // Each chapter is its own document and loads the face again. With `swap`
  // the text first painted in the fallback (Noto Serif) and then switched — a
  // visible flash on every chapter for any face but the default. `block` keeps
  // the text unseen for the few ms the cached face takes instead.
  test("a chosen face appears once, without the fallback painting first", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await setFont(page, "spectral");
    await page.reload();
    await startReading(page, "The Lamplighter");
    await expect(chapter(page).locator("p").first()).toContainText("paragraph 1.");
    const faces = await chapter(page)
      .locator("body")
      .evaluate((b) => [...b.ownerDocument.fonts].map((f) => `${f.family} ${f.display}`));
    expect(faces.length).toBeGreaterThan(0);
    expect(faces.filter((f) => !f.endsWith(" block"))).toEqual([]);
  });

  // Each chapter is its own document. Left to the theme's @font-face rules,
  // every chapter fetched the face again (through the service worker on a
  // phone), kept its text unseen until it arrived and then laid itself out a
  // second time — most of what a chapter change cost. The app loads the face
  // once and hands it to each chapter loaded, so a chapter fetches nothing.
  for (const [font, file] of [
    ["default", "NotoSerif-"],
    ["spectral", "Spectral-"],
  ]) {
    test(`${font}: a new chapter gets the face already loaded, without fetching it`, async ({ page }) => {
      await openApp(page);
      await importBook(page, "basic.epub", "The Lamplighter");
      if (font !== "default") {
        await setFont(page, font);
        await page.reload();
      }
      await startReading(page, "The Lamplighter");
      await expect(chapter(page).locator("h1")).toHaveText("Chapter 1");
      // The app has loaded the face (in its own document, not a chapter's).
      await expect
        .poll(() =>
          page.evaluate(
            (file) => performance.getEntriesByType("resource").some((e) => e.name.includes(file)),
            file
          )
        )
        .toBe(true);
      await chapter(page).locator(".cn-card").click();
      await expect(chapter(page).locator("h1")).toHaveText("Chapter 2");

      const fetched = [];
      page.on("request", (r) => r.url().includes("/fonts/") && fetched.push(r.url()));
      await chapter(page).locator(".cn-card").click();
      await expect(chapter(page).locator("h1")).toHaveText("Chapter 3");
      // The chapter's theme leaves the face's rules out, its font set holds the
      // face loaded, and the text is drawn in it.
      const doc = await chapter(page)
        .locator("body")
        .evaluate((b, file) => {
          const d = b.ownerDocument;
          return {
            rules: d.getElementById("webnovel-theme").textContent.includes(file),
            loaded: d.fonts.status,
          };
        }, file);
      expect(doc).toEqual({ rules: false, loaded: "loaded" });
      await expect
        .poll(async () => (await drawnFonts(page, "Chapter 3, paragraph 1.")).map((f) => f.isCustomFont))
        .toEqual([true]);
      expect(fetched).toEqual([]);
    });
  }

  // Spectral, Literata and Merriweather ship Latin only; their stacks fall
  // back to the bundled Noto Serif, so Cyrillic looks the same on every device.
  for (const font of ["default", "spectral"]) {
    test(`${font}: Cyrillic is drawn with the bundled Noto Serif`, async ({ page }) => {
      await openApp(page);
      await importBook(page, "unicode.epub", "Élan & Ünïcode");
      if (font !== "default") {
        await setFont(page, font);
        await page.reload();
      }
      await startReading(page, "Élan & Ünïcode");
      // Chapter 2 of the fixture is titled in Cyrillic.
      await chapter(page).locator(".cn-card").click();
      await expect(chapter(page).locator("h1")).toHaveText("Глава 2");
      // Every face used is the app's own; Noto Serif draws the Cyrillic (the
      // digit and space may come from the chosen face).
      await expect
        .poll(async () => {
          const fonts = await drawnFonts(page, "Глава 2", "h1");
          return {
            allBundled: fonts.every((f) => f.isCustomFont),
            noto: fonts.some((f) => /^Noto Serif/.test(f.familyName) && f.glyphCount >= 5),
          };
        })
        .toEqual({ allBundled: true, noto: true });
    });
  }

  test("each Settings typeface button is drawn in its own face", async ({ page }) => {
    await openApp(page);
    await page.locator("#lib-settings").click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "settings");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    for (const [label, family] of [
      ["Noto Serif", /^Noto Serif/],
      ["Spectral", /^Spectral/],
      ["Merriweather", /^Merriweather/],
      ["Literata", /^Literata/],
      ["Inter", /^Inter/],
      ["Legible", /^Atkinson Hyperlegible Next/],
    ]) {
      const span = page.locator(`.set-font[aria-label='${label}'] span`).first();
      await expect(span).toBeVisible();
      await expect
        .poll(async () => {
          const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
          const { nodeId } = await cdp.send("DOM.querySelector", {
            nodeId: root.nodeId,
            selector: `.set-font[aria-label='${label}'] span`,
          });
          const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
          return fonts.map((f) => ({ name: f.familyName, bundled: f.isCustomFont }));
        }, label)
        .toEqual([{ name: expect.stringMatching(family), bundled: true }]);
    }
  });

  // A dialog's text is part of the app, not of a book: it is drawn in the
  // app's own sans-serif, like its title and buttons — not in the reading
  // serif (it once was Spectral, which looked out of place).
  test("a dialog's text is drawn in the app's sans-serif, like its title", async ({ page }) => {
    await openApp(page);
    await importBooks(page, "notes.txt");
    await expect(page.locator("#confirm-title")).toHaveText("Nothing to import");
    const family = (sel) => page.locator(sel).evaluate((n) => getComputedStyle(n).fontFamily);
    expect(await family("#confirm-body")).toBe(await family("#confirm-title"));
    await expect
      .poll(async () => (await drawnFonts(page, "notes.txt")).map((f) => f.isCustomFont))
      .toEqual([false]);
  });
});
