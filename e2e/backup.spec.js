// Backups: a backup file made on one device brought back on another (a fresh
// browser context — a new phone), the reading-data backup laid over books
// imported again, the iPhone's share-sheet path, and the safety copy taken
// at an update undoing a change.
import {
  test,
  expect,
  openApp,
  importBook,
  startReading,
  scrollChapter,
  leaveReader,
  tile,
} from "./helpers.js";

// Every record of a store, files left out (they don't cross evaluate).
const dump = (page, store) =>
  page.evaluate(
    (store) =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open("webnovel-reader");
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const q = db.transaction(store).objectStore(store).getAll();
          q.onsuccess = () => {
            db.close();
            resolve(
              q.result.map(({ fileBlob, coverBlob, ...rest }) => ({
                ...rest,
                fileSize: fileBlob?.size ?? null,
                hasCover: !!coverBlob,
              }))
            );
          };
        };
      }),
    store
  );

// No "Save as" picker: the backup downloads (the picker can't be driven here).
const noPicker = (page) => page.addInitScript(() => delete window.showSaveFilePicker);

async function openStorage(page) {
  await page.locator("#lib-settings").click();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "settings");
  await page.getByRole("tab", { name: "Storage" }).click();
  await expect(page.locator("[data-key='backup:status']")).toBeVisible();
}

// The safety copies fold away under Restore: unfold them.
async function showSnapshots(page) {
  const toggle = page.locator("[data-key='snapshots:toggle']");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function readABit(page, title) {
  await startReading(page, title);
  await scrollChapter(page, 0.6);
  await leaveReader(page);
}

// Make a backup of `kind` ("full" / "data") and save the download to disk.
async function backUp(page, kind, testInfo) {
  const download = page.waitForEvent("download");
  await page.locator(`[data-key='backup:kind:${kind}']`).click();
  await page.locator("[data-key='backup:start']").click();
  const d = await download;
  expect(d.suggestedFilename()).toMatch(
    kind === "full" ? /^Ream backup \d{4}-\d\d-\d\d\.zip$/ : /^Ream reading data \d{4}-\d\d-\d\d\.zip$/
  );
  const path = testInfo.outputPath(d.suggestedFilename());
  await d.saveAs(path);
  await expect(page.locator("[data-key='backup:note']")).toContainText("Downloaded");
  return path;
}

async function restore(page, path, { expectBody } = {}) {
  await page.locator("[data-key='backup:file']").setInputFiles(path);
  await expect(page.locator("#confirm-title")).toHaveText("Restore this backup?");
  if (expectBody) await expect(page.locator("#confirm-body")).toContainText(expectBody);
  await page.locator("#confirm-ok").click();
  await expect(page.locator("#confirm-title")).toHaveText("Restored");
  const body = await page.locator("#confirm-body").textContent();
  await Promise.all([page.waitForEvent("load"), page.locator("#confirm-ok").click()]);
  await expect(page.locator("#library")).toBeVisible();
  return body;
}

async function freshDevice(browser) {
  const ctx = await browser.newContext(test.info().project.use);
  const page = await ctx.newPage();
  await noPicker(page);
  await openApp(page);
  return { ctx, page };
}

test.describe("backup", () => {
  test("a full backup brings the whole library back on a new device", async ({ page, browser }, testInfo) => {
    await noPicker(page);
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    // No backup yet: the Library reminds, and the reminder opens Storage.
    await expect(page.locator("#backup-note")).toBeVisible();
    await expect(page.locator("#backup-note")).toHaveText("Back up your library");
    await readABit(page, "The Lamplighter");
    const [before] = await dump(page, "progress");
    expect(before).toBeTruthy();

    await page.locator("#backup-note").click();
    await expect(page.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("[data-key='backup:status']")).toContainText("Not backed up yet");
    const path = await backUp(page, "full", testInfo);
    await expect(page.locator("[data-key='backup:status']")).toContainText("Backed up today");
    await expect(page.locator("[data-key='backup:full-last']")).toContainText("Last: today");
    await page.goBack();
    await expect(page.locator("#backup-note")).toBeHidden();

    // A new phone: nothing there, then the backup.
    const { ctx, page: other } = await freshDevice(browser);
    await openStorage(other);
    const msg = await restore(other, path, { expectBody: "1 book, progress in 1" });
    expect(msg).toContain("1 book and your reading are back.");
    await expect(tile(other, "The Lamplighter")).toBeVisible();
    const [book] = await dump(other, "books");
    const [orig] = await dump(page, "books");
    expect(book).toMatchObject({
      id: orig.id,
      title: "The Lamplighter",
      fileSize: orig.fileSize,
      hasCover: orig.hasCover,
    });
    const [after] = await dump(other, "progress");
    expect(after).toEqual(before);
    // The restore left a safety copy of the (empty) library before it? No:
    // an empty library has nothing to keep.
    await openStorage(other);
    // Folded away under Restore until asked for.
    await expect(other.locator("[data-key='snapshot:none']")).toHaveCount(0);
    await showSnapshots(other);
    await expect(other.locator("[data-key='snapshot:none']")).toBeVisible();
    // The book opens and reads.
    await other.goBack();
    await startReading(other, "The Lamplighter");
    await ctx.close();
  });

  test("a reading-data backup puts progress back on the same books imported again", async ({
    page,
    browser,
  }, testInfo) => {
    await noPicker(page);
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await readABit(page, "The Lamplighter");
    const [before] = await dump(page, "progress");
    await openStorage(page);
    const path = await backUp(page, "data", testInfo);

    const { ctx, page: other } = await freshDevice(browser);
    await importBook(other, "basic.epub", "The Lamplighter");
    const [fresh] = await dump(other, "books");
    expect(await dump(other, "progress")).toEqual([]);
    await openStorage(other);
    await restore(other, path, { expectBody: "reading data only" });
    const [after] = await dump(other, "progress");
    // The same reading, now on this device's copy of the book.
    expect(after).toEqual({ ...before, bookId: fresh.id });
    const [book] = await dump(other, "books");
    expect(book.id).toBe(fresh.id);
    expect(book.fileSize).toBe(fresh.fileSize);
    // A safety copy of the library as it was before the restore.
    await openStorage(other);
    await showSnapshots(other);
    await expect(other.locator("[data-snapshot='restore']")).toHaveCount(1);
    await ctx.close();
  });

  test("a reading-data backup without its books says which couldn't come back", async ({
    page,
    browser,
  }, testInfo) => {
    await noPicker(page);
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await openStorage(page);
    const path = await backUp(page, "data", testInfo);
    const { ctx, page: other } = await freshDevice(browser);
    await openStorage(other);
    const msg = await restore(other, path);
    expect(msg).toContain("The Lamplighter");
    expect(await dump(other, "books")).toEqual([]);
    await ctx.close();
  });

  test("a file that isn't a backup is refused, nothing changed", async ({ page }, testInfo) => {
    await openApp(page);
    await openStorage(page);
    const bogus = testInfo.outputPath("not-a-backup.zip");
    await (await import("node:fs/promises")).writeFile(bogus, "hello");
    await page.locator("[data-key='backup:file']").setInputFiles(bogus);
    await expect(page.locator("#confirm-title")).toHaveText("Can’t restore this file");
    await expect(page.locator("#confirm-body")).toContainText("isn’t a Ream backup");
    await page.locator("#confirm-ok").click();
  });

  test("on an iPhone the backup is made, then a tap shares it", async ({ page }) => {
    await page.addInitScript(() => {
      delete window.showSaveFilePicker;
      Object.defineProperty(navigator, "userAgent", {
        get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
      });
      navigator.share = async ({ files }) => {
        window.__shared = { name: files[0].name, size: files[0].size, type: files[0].type };
      };
    });
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await openStorage(page);
    await expect(page.locator("[data-key='backup:note']")).toContainText("Save to Files");
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Ready");
    await page.locator("[data-key='backup:save']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Backup handed over");
    const shared = await page.evaluate(() => window.__shared);
    expect(shared.name).toMatch(/^Ream backup .*\.zip$/);
    expect(shared.type).toBe("application/zip");
    expect(shared.size).toBeGreaterThan(1000);
    await expect(page.locator("[data-key='backup:status']")).toContainText("Backed up today");
  });

  test("where the browser has a Save-as picker, the backup is written where you chose", async ({ page }) => {
    await page.addInitScript(() => {
      window.showSaveFilePicker = async ({ suggestedName }) => ({
        name: "My Drive backup.zip",
        createWritable: async () => ({
          write: async (blob) =>
            (window.__written = { asked: suggestedName, size: blob.size, type: blob.type }),
          close: async () => {},
        }),
      });
    });
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await openStorage(page);
    await page.locator("[data-key='backup:kind:data']").click();
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved as “My Drive backup.zip”");
    const written = await page.evaluate(() => window.__written);
    expect(written.asked).toMatch(/^Ream reading data \d{4}-\d\d-\d\d\.zip$/);
    expect(written.type).toBe("application/zip");
    await expect(page.locator("[data-key='backup:data-last']")).toContainText("Last: today");
  });

  test("a safety copy is taken at an update, and going back to it undoes a change", async ({ page }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    // Pretend the library was last opened by an older Ream: the next launch is an update.
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const r = indexedDB.open("ream-safety", 1);
          r.onerror = () => reject(r.error);
          r.onsuccess = () => {
            const t = r.result.transaction("meta", "readwrite");
            t.objectStore("meta").put("0.0.1", "lastVersion");
            t.oncomplete = () => (r.result.close(), resolve());
          };
        })
    );
    await page.reload();
    await expect(tile(page, "The Lamplighter")).toBeVisible();

    // A change after the update…
    await page.locator("#lib-settings").click();
    await page.getByRole("tab", { name: "Books" }).click();
    await page.locator(".set-theme[aria-label='Sepia']").click();
    await expect(page.locator(".set-theme[aria-label='Sepia']")).toHaveAttribute("aria-checked", "true");

    // …undone from the safety copy.
    await page.getByRole("tab", { name: "Storage" }).click();
    await showSnapshots(page);
    const copy = page.locator("[data-snapshot='update']");
    await expect(copy).toHaveCount(1);
    await expect(copy).toContainText("Before Ream");
    await expect(copy).toContainText("1 book");
    await copy.getByRole("button", { name: "Go back" }).click();
    await expect(page.locator("#confirm-title")).toHaveText("Go back to this safety copy?");
    await page.locator("#confirm-ok").click();
    await expect(page.locator("#confirm-title")).toHaveText("Restored");
    await Promise.all([page.waitForEvent("load"), page.locator("#confirm-ok").click()]);
    await expect(tile(page, "The Lamplighter")).toBeVisible();
    await page.locator("#lib-settings").click();
    await page.getByRole("tab", { name: "Books" }).click();
    await expect(page.locator(".set-theme[aria-label='Dark']")).toHaveAttribute("aria-checked", "true");
    // Going back was itself kept, so it can be undone too.
    await page.getByRole("tab", { name: "Storage" }).click();
    await showSnapshots(page);
    await expect(page.locator("[data-snapshot='restore']")).toHaveCount(1);
    await expect(page.locator("[data-part='snapshots']")).toContainText("2 copies");
  });
});
