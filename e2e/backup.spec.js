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

// Open a backup file in the restore sheet, optionally change what comes back
// (`choose`), restore it, and reload. Returns what the sheet said came back.
async function restore(page, path, { choose } = {}) {
  await page.locator("[data-key='backup:file']").setInputFiles(path);
  await expect(page.locator("#restore-title")).toHaveText("Restore this backup?");
  if (choose) await choose(page);
  await page.locator("#restore-ok").click();
  await expect(page.locator("#restore-title")).toHaveText("Restored");
  const body = await page.locator("#restore-body").textContent();
  await Promise.all([page.waitForEvent("load"), page.locator("#restore-ok").click()]);
  await expect(page.locator("#library")).toBeVisible();
  return body;
}
const sheet = (page, key) => page.locator(`#restore-card [data-key='restore:${key}']`);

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
    // Just imported: no reminder (that comes two weeks on — see below).
    await expect(page.locator("#backup-note")).toBeHidden();
    await readABit(page, "The Lamplighter");
    const [before] = await dump(page, "progress");
    expect(before).toBeTruthy();

    await openStorage(page);
    await expect(page.locator("[data-key='backup:status']")).toContainText("Not backed up yet");
    const path = await backUp(page, "full", testInfo);
    await expect(page.locator("[data-key='backup:status']")).toContainText("Backed up today");
    await expect(page.locator("[data-key='backup:full-last']")).toContainText("Last: today");
    await page.goBack();
    await expect(page.locator("#backup-note")).toBeHidden();

    // A new phone: nothing there, then the backup.
    const { ctx, page: other } = await freshDevice(browser);
    await openStorage(other);
    const msg = await restore(other, path, {
      choose: async (p) => {
        await expect(sheet(p, "meta")).toContainText("Everything");
        await expect(sheet(p, "books")).toContainText("1 of 1");
        await expect(sheet(p, "progress")).toContainText("1 book");
      },
    });
    expect(msg).toContain("Back: 1 book, your progress");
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
    await restore(other, path, { choose: (p) => expect(sheet(p, "meta")).toContainText("Reading only") });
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
    await other.locator("[data-key='backup:file']").setInputFiles(path);
    await expect(sheet(other, "missing")).toContainText("1 book can’t come back");
    await expect(sheet(other, "books").locator("input")).toBeDisabled();
    await other.locator("[data-key='restore:pick-books']").click();
    await expect(other.locator("#restore-card [data-book]")).toContainText("Not here — import it first");
    await other.locator("#restore-cancel").click();
    await expect(other.locator("#restore-sheet")).toBeHidden();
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
    await expect(page.locator("[data-key='backup:where']")).toContainText("Save to Files");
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

  test("where the browser has a Save-as picker, the backup goes where you chose — and there again next time", async ({
    page,
  }) => {
    // The picker hands out a real file handle (from the origin's private file
    // system), as Chrome's does: it can be kept across launches and written again.
    await page.addInitScript(() => {
      window.__asked = [];
      window.__n = 0;
      window.showSaveFilePicker = async ({ suggestedName }) => {
        window.__asked.push(suggestedName);
        const dir = await navigator.storage.getDirectory();
        return dir.getFileHandle(`picked-${++window.__n}.zip`, { create: true });
      };
    });
    const sizeOf = (name) =>
      page.evaluate(async (name) => {
        const dir = await navigator.storage.getDirectory();
        return (await (await dir.getFileHandle(name)).getFile()).size;
      }, name);
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await openStorage(page);
    await page.locator("[data-key='backup:kind:data']").click();
    await expect(page.locator("[data-key='backup:place']")).toHaveCount(0);
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved as “picked-1.zip”");
    // From now on the row above the button names that file, replaced each time.
    await expect(page.locator("[data-key='backup:place']")).toHaveText("picked-1.zip");
    await expect(page.locator("[data-key='backup:where']")).toContainText("replaced each time");
    expect(await page.evaluate(() => window.__asked)).toEqual(["Ream reading data.zip"]);
    const first = await sizeOf("picked-1.zip");
    expect(first).toBeGreaterThan(100);
    await expect(page.locator("[data-key='backup:data-last']")).toContainText("Last: today");

    // The next one: the same file, written over without asking. (Kept across
    // launches too — the handle is stored — but reloading with a file handle
    // stored crashes CI's headless Chromium, so that part is checked by hand.)
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved as");
    await page.evaluate(() => (window.__asked = []));
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved over “picked-1.zip”");
    expect(await page.evaluate(() => window.__asked)).toEqual([]);
    expect(await sizeOf("picked-1.zip")).toBeGreaterThan(100);

    // Everything has its own place: its first backup still asks.
    await page.locator("[data-key='backup:kind:full']").click();
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved as “picked-2.zip”");
    expect(await page.evaluate(() => window.__asked)).toEqual(["Ream backup.zip"]);

    // "Save somewhere else" asks again (suggesting the current name), and the
    // new place is the one kept.
    await page.locator("[data-key='backup:kind:data']").click();
    await page.evaluate(() => (window.__asked = []));
    await page.locator("[data-key='backup:start']").click(); // over picked-1, no picker
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved over “picked-1.zip”");
    // Where the next one goes stays in view, above the button.
    await expect(page.locator("[data-key='backup:place']")).toHaveText("picked-1.zip");
    await page.evaluate(() => (window.__asked = []));
    await page.locator("[data-key='backup:change']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved as “picked-3.zip”");
    expect(await page.evaluate(() => window.__asked)).toEqual(["picked-1.zip"]);
    await expect(page.locator("[data-key='backup:place']")).toHaveText("picked-3.zip");
  });

  test("a remembered file that is gone is forgotten, and the next tap asks again", async ({ page }) => {
    await page.addInitScript(() => {
      window.__asked = 0;
      window.showSaveFilePicker = async () => {
        window.__asked++;
        const dir = await navigator.storage.getDirectory();
        return dir.getFileHandle(`picked-${window.__asked}.zip`, { create: true });
      };
    });
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await openStorage(page);
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved as “picked-1.zip”");
    // The file is gone (deleted from the cloud folder): writing to it fails.
    await page.evaluate(() => {
      const real = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = function (...a) {
        if (this.name === "picked-1.zip") return Promise.reject(new DOMException("Gone", "NotFoundError"));
        return real.apply(this, a);
      };
    });
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("can’t be written any more");
    await page.locator("[data-key='backup:start']").click();
    await expect(page.locator("[data-key='backup:note']")).toContainText("Saved as “picked-2.zip”");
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
    // Kept gzipped: a Blob of their records, nothing else.
    const stored = await snapshotShapes(page);
    expect(stored).toHaveLength(2);
    for (const r of stored) expect(r).toEqual({ packed: true, data: false });
  });

  test("a safety copy kept the old way (not packed) is packed in the background, and still goes back", async ({
    page,
  }) => {
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    // A copy as older Ream kept it: the records themselves, one setting changed.
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const r = indexedDB.open("ream-safety", 1);
          r.onerror = () => reject(r.error);
          r.onsuccess = () => {
            const t = r.result.transaction(["snapshots", "meta"], "readwrite");
            t.objectStore("snapshots").put({
              id: 1,
              at: Date.now() - 60000,
              reason: "update",
              version: "0.0.1",
              fromVersion: null,
              summary: { books: 0, progress: 0 },
              data: {
                books: [],
                series: [],
                progress: [],
                stats: [],
                kv: [["ui", { readerPrefs: { theme: "sepia" } }]],
              },
              local: [],
            });
            t.objectStore("meta").put("0.0.1", "lastVersion"); // the next launch takes a new copy
            t.oncomplete = () => (r.result.close(), resolve());
          };
        })
    );
    await page.reload();
    await expect(tile(page, "The Lamplighter")).toBeVisible();
    await expect
      .poll(() => snapshotShapes(page))
      .toEqual([
        { packed: true, data: false },
        { packed: true, data: false },
      ]);

    await page.locator("#lib-settings").click();
    await page.getByRole("tab", { name: "Storage" }).click();
    await showSnapshots(page);
    await page.locator("[data-key='snapshot:1:restore']").click();
    await page.locator("#confirm-ok").click();
    await expect(page.locator("#confirm-title")).toHaveText("Restored");
    await Promise.all([page.waitForEvent("load"), page.locator("#confirm-ok").click()]);
    await page.locator("#lib-settings").click();
    await page.getByRole("tab", { name: "Books" }).click();
    await expect(page.locator(".set-theme[aria-label='Sepia']")).toHaveAttribute("aria-checked", "true");
  });
});

// How the safety copies are stored, oldest first: { packed, data }.
function snapshotShapes(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open("ream-safety", 1);
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const q = r.result.transaction("snapshots").objectStore("snapshots").getAll();
          q.onsuccess = () => {
            r.result.close();
            resolve(q.result.map((x) => ({ packed: x.packed instanceof Blob, data: "data" in x })));
          };
        };
      })
  );
}

test.describe("restore", () => {
  async function fullBackupOf(page, testInfo, ...books) {
    await noPicker(page);
    await openApp(page);
    for (const [file, title] of books) await importBook(page, file, title);
    await openStorage(page);
    return backUp(page, "full", testInfo);
  }

  test("a new phone restores from the empty Library, and only the books chosen", async ({
    page,
    browser,
  }, testInfo) => {
    const path = await fullBackupOf(
      page,
      testInfo,
      ["basic.epub", "The Lamplighter"],
      ["long.epub", "Long Road"]
    );
    const { ctx, page: other } = await freshDevice(browser);
    const chooser = other.waitForEvent("filechooser");
    await other.locator("[data-key='empty:restore']").click();
    // This build knows the cloud services too: a file is one of the choices.
    await other.locator("#action-card .action-item", { hasText: "A backup file" }).click();
    await (await chooser).setFiles(path);
    await expect(other.locator("#restore-title")).toHaveText("Restore this backup?");
    await expect(sheet(other, "books")).toContainText("2 of 2");
    await other.locator("[data-key='restore:pick-books']").click();
    await other
      .locator("#restore-card [data-book]")
      .filter({ hasText: "Long Road" })
      .locator("input")
      .uncheck();
    await expect(sheet(other, "books")).toContainText("1 of 2");
    await other.locator("#restore-ok").click();
    await expect(other.locator("#restore-body")).toContainText("Back: 1 book");
    await Promise.all([other.waitForEvent("load"), other.locator("#restore-ok").click()]);
    await expect(tile(other, "The Lamplighter")).toBeVisible();
    await expect(tile(other, "Long Road")).toHaveCount(0);
    // What came back is in that backup file: nothing to remind about.
    await expect(other.locator("#backup-note")).toBeHidden();
    await ctx.close();
  });

  test("a backup .zip picked like a book opens the restore", async ({ page }, testInfo) => {
    const path = await fullBackupOf(page, testInfo, ["basic.epub", "The Lamplighter"]);
    await page.goBack();
    await page.setInputFiles("#file-input", path);
    await expect(page.locator("#restore-title")).toHaveText("Restore this backup?");
    await page.locator("#restore-cancel").click();
    await expect(page.locator("#restore-sheet")).toBeHidden();
  });

  test("a part left out stays as it is here", async ({ page }, testInfo) => {
    const path = await fullBackupOf(page, testInfo, ["basic.epub", "The Lamplighter"]);
    await page.getByRole("tab", { name: "Books" }).click();
    await page.locator(".set-theme[aria-label='Sepia']").click();
    await page.getByRole("tab", { name: "Storage" }).click();
    await restore(page, path, { choose: (p) => sheet(p, "settings").locator("input").uncheck() });
    await page.locator("#lib-settings").click();
    await page.getByRole("tab", { name: "Books" }).click();
    await expect(page.locator(".set-theme[aria-label='Sepia']")).toHaveAttribute("aria-checked", "true");
    // With settings in, the backup's look comes back.
    await page.getByRole("tab", { name: "Storage" }).click();
    await restore(page, path);
    await page.locator("#lib-settings").click();
    await page.getByRole("tab", { name: "Books" }).click();
    await expect(page.locator(".set-theme[aria-label='Dark']")).toHaveAttribute("aria-checked", "true");
  });
});

test("a book imported after the last full backup is called out in Storage, not nagged about", async ({
  page,
}, testInfo) => {
  await noPicker(page);
  await openApp(page);
  await importBook(page, "basic.epub", "The Lamplighter");
  await openStorage(page);
  await backUp(page, "full", testInfo);
  await page.goBack();
  await importBook(page, "long.epub", "Long Road");
  // Whoever imported it still has the file: the Library doesn't remind.
  await expect(page.locator("#backup-note")).toBeHidden();
  await openStorage(page);
  await expect(page.locator("[data-key='backup:why']")).toContainText("“Long Road” isn’t in any backup yet");
});

test("the Library reminds every two weeks, not sooner", async ({ page, allowedErrors }, testInfo) => {
  const day = 86400000;
  // The fake clock is a script Playwright injects into every frame; the
  // Settings preview's sandbox refuses it (as it should any script).
  allowedErrors.push(/Blocked script execution in 'about:srcdoc'/);
  await page.clock.install();
  await page.clock.resume(); // real time flows; setSystemTime jumps ahead
  const later = async (days) => {
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + days * day);
    // Back to the Library, which checks again.
    await page.locator("#lib-settings").click();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "settings");
    await page.goBack();
    await expect(page.locator("#app")).toHaveAttribute("data-route", "library");
  };
  await noPicker(page);
  await openApp(page);
  await importBook(page, "basic.epub", "The Lamplighter");
  await expect(page.locator("#backup-note")).toBeHidden();
  await later(13);
  await expect(page.locator("#backup-note")).toBeHidden();
  // Two weeks since the first book, and never backed up.
  await later(2);
  await expect(page.locator("#backup-note-text")).toHaveText("Your books live only on this device");
  await expect(page.locator("#backup-note-cta")).toHaveText("Back up");
  // A call to action: the action is drawn as a pill, not as more footer text.
  await expect(page.locator("#backup-note-cta")).toHaveCSS("border-radius", "999px");
  await page.locator("#backup-note").click();
  await expect(page.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");
  await backUp(page, "full", testInfo);
  await page.goBack();
  await expect(page.locator("#backup-note")).toBeHidden();
  // Something new since, but not two weeks yet: no reminder.
  await importBook(page, "long.epub", "Long Road");
  await later(10);
  await expect(page.locator("#backup-note")).toBeHidden();
  await later(5);
  await expect(page.locator("#backup-note-text")).toHaveText("Last backup 2 weeks ago");
  await expect(page.locator("#backup-note-cta")).toHaveText("Back up now");
});
