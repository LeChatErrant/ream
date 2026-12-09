// Backing up to the cloud: connecting Google Drive or Dropbox, Back up now
// sending there, and a new phone fetching a backup back — all against the
// stand-ins in cloud-fakes.js (the build carries test ids for both services).
import { test, expect, openApp, importBook, tile } from "./helpers.js";
import { fakeDrive, makeDrive, fakeDropbox, makeDropbox } from "./cloud-fakes.js";

async function openStorage(page) {
  await page.locator("#lib-settings").click();
  await expect(page.locator("#app")).toHaveAttribute("data-route", "settings");
  await page.getByRole("tab", { name: "Storage" }).click();
  await expect(page.locator("[data-key='backup:status']")).toBeVisible();
}
const note = (page) => page.locator("[data-key='backup:note']");
const backUp = (page) => page.locator("[data-key='backup:start']").click();

const backups = (page) => page.locator("#action-card .action-item:not(.action-item--cancel)");
// The list of cloud backups is up: pick the newest and restore it.
async function restoreNewest(page) {
  await expect(backups(page).first()).toBeVisible();
  await backups(page).first().click();
  await expect(page.locator("#restore-title")).toHaveText("Restore this backup?");
  await page.locator("#restore-ok").click();
  await expect(page.locator("#restore-title")).toHaveText("Restored");
  await Promise.all([page.waitForEvent("load"), page.locator("#restore-ok").click()]);
  await expect(page.locator("#library")).toBeVisible();
}

test.describe("cloud", () => {
  test("with no cloud connected, both services are offered and backups stay files", async ({ page }) => {
    await openApp(page);
    await openStorage(page);
    await expect(page.locator("[data-key='cloud:connect:gdrive']")).toBeVisible();
    await expect(page.locator("[data-key='cloud:connect:dropbox']")).toBeVisible();
    await expect(page.locator("[data-key='backup:cloud-restore']")).toHaveCount(0);
  });

  test("Google Drive: connect, back up there, and a new phone restores from it", async ({
    page,
    browser,
    context,
  }) => {
    const drive = makeDrive();
    await fakeDrive(context, drive);
    await page.addInitScript(() => (window.__gisExpires = 200)); // under the 5 minutes Ream wants left: asked again
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await openStorage(page);

    await page.locator("[data-key='cloud:connect:gdrive']").click();
    const row = page.locator("[data-key='cloud:gdrive']");
    await expect(row).toContainText("Connected");
    await expect(row).toContainText("reader@gmail.com");
    // Said once, in the Cloud card: the Backup card's note stays quiet.
    await expect(note(page)).not.toContainText("Connected");
    expect(await page.evaluate(() => window.__gisCalls)).toEqual([
      {
        scope: "https://www.googleapis.com/auth/drive.file",
        client: "test-google-client",
        prompt: "consent",
      },
    ]);
    await expect(page.locator("[data-key='backup:place']")).toContainText(
      "Goes to Google Drive › Ream backups"
    );

    await backUp(page);
    await expect(note(page)).toContainText("Sent to Google Drive › Ream backups");
    await expect(page.locator("[data-key='backup:status']")).toContainText("Backed up today");
    const folder = [...drive.files.values()].find((f) => f.mimeType === "application/vnd.google-apps.folder");
    expect(folder.name).toBe("Ream backups");
    const sent = [...drive.files.values()].filter((f) => f.parents?.includes(folder.id));
    expect(sent).toHaveLength(1);
    expect(sent[0].name).toMatch(/^Ream backup \d{4}-\d\d-\d\d \d\d\.\d\d\.zip$/);
    expect(sent[0].size).toBeGreaterThan(1000);
    // The access had run out: Google's window came back for a moment, without asking again.
    expect((await page.evaluate(() => window.__gisCalls)).map((c) => c.prompt)).toEqual(["consent", ""]);

    // The list of backups there says what each one is, and when.
    await page.locator("[data-key='backup:cloud-restore']").click();
    await expect(backups(page)).toHaveCount(1);
    await expect(backups(page).first()).toContainText("Everything");
    await expect(backups(page).first()).toContainText("Today");
    await page.locator("#action-card .action-item--cancel").click();

    // A new phone: from the empty Library, "Restore from a backup" › Google
    // Drive connects it and lists what is there.
    const ctx = await browser.newContext(test.info().project.use);
    await fakeDrive(ctx, drive);
    const other = await ctx.newPage();
    await openApp(other);
    await other.locator("[data-key='empty:restore']").click();
    await other.locator("#action-card .action-item", { hasText: "Google Drive" }).click();
    await expect(other.locator("#app")).toHaveAttribute("data-route", "settings");
    await restoreNewest(other);
    await expect(tile(other, "The Lamplighter")).toBeVisible();
    await ctx.close();
  });

  test("Google Drive: a closed sign-in says so, and nothing is connected", async ({ page, context }) => {
    await fakeDrive(context, makeDrive());
    await page.addInitScript(() => (window.__gisDeny = true));
    await openApp(page);
    await openStorage(page);
    await page.locator("[data-key='cloud:connect:gdrive']").click();
    // Said in the Cloud card, by the button that was tapped.
    await expect(page.locator("[data-key='cloud:note']")).toContainText("Google’s sign-in was closed");
    await expect(page.locator("[data-key='cloud:connect:gdrive']")).toBeVisible();
  });

  test("Dropbox from the empty Library: sign in on dropbox.com, come back to the backups there", async ({
    page,
    context,
  }) => {
    const box = makeDropbox();
    await fakeDropbox(context, box);
    // A backup is already there, sent from another phone.
    box.files.set("/Ream backup 2026-12-01 21.04.zip", {
      name: "Ream backup 2026-12-01 21.04.zip",
      body: Buffer.from("not opened in this test"),
      at: "2026-12-01T21:04:00Z",
    });
    await openApp(page);
    await page.locator("[data-key='empty:restore']").click();
    await Promise.all([
      page.waitForEvent("load"),
      page.locator("#action-card .action-item", { hasText: "Dropbox" }).click(),
    ]);
    await expect(page.locator("[data-key='cloud:dropbox']")).toContainText("Connected");
    await expect(page.locator("#action-card .action-title")).toHaveText("Restore from Dropbox");
    await expect(backups(page)).toHaveCount(1);
    await expect(backups(page).first()).toContainText("Everything");
  });

  test("Dropbox: sign in on dropbox.com and come back connected; backups go there, a lapsed access is renewed", async ({
    page,
    context,
  }) => {
    const box = makeDropbox();
    await fakeDropbox(context, box);
    await openApp(page);
    await importBook(page, "basic.epub", "The Lamplighter");
    await openStorage(page);

    await Promise.all([
      page.waitForEvent("load"),
      page.locator("[data-key='cloud:connect:dropbox']").click(),
    ]);
    // Back in Ream, on Storage, connected — and the address is clean again.
    await expect(page.locator("[data-key='cloud:dropbox']")).toContainText("Connected");
    await expect(page.locator("[data-key='cloud:dropbox']")).toContainText("reader@example.com");
    expect(new URL(page.url()).search).toBe("");
    expect(box.authorize).toMatchObject({
      client_id: "test-dropbox-key",
      response_type: "code",
      code_challenge_method: "S256",
      token_access_type: "offline",
    });
    expect(box.exchange.code).toBe("dbx-code");
    expect(box.exchange.code_verifier.length).toBeGreaterThanOrEqual(43);

    await page.locator("[data-key='backup:kind:data']").click();
    await backUp(page);
    await expect(note(page)).toContainText("Sent to Dropbox › Apps");
    expect([...box.files.keys()]).toEqual([
      expect.stringMatching(/^\/Ream reading data \d{4}-\d\d-\d\d \d\d\.\d\d\.zip$/),
    ]);

    // The access lapses: Ream renews it with the refresh token, no sign-in.
    box.expireNext = true;
    await page.locator("[data-key='backup:kind:full']").click();
    await backUp(page);
    await expect(note(page)).toContainText("Sent to Dropbox › Apps");
    expect(box.refreshed).toBe(1);
    expect(box.files.size).toBe(2);

    // Restore lists what is there.
    await page.locator("[data-key='backup:cloud-restore']").click();
    await expect(backups(page)).toHaveCount(2);
    await expect(backups(page).nth(0)).toContainText("Everything");
    await expect(backups(page).nth(1)).toContainText("Reading only");
    await page.locator("#action-card .action-item--cancel").click();

    // "Save to a file instead" still makes a file, this once.
    await page.addInitScript(() => delete window.showSaveFilePicker);
    await page.evaluate(() => delete window.showSaveFilePicker);
    const download = page.waitForEvent("download");
    await page.locator("[data-key='backup:to-file']").click();
    expect((await download).suggestedFilename()).toMatch(/^Ream backup .*\.zip$/);

    // Disconnect: back to the choice of services.
    await page.locator("[data-key='cloud:disconnect']").click();
    await page.locator("#confirm-ok").click();
    await expect(page.locator("[data-key='cloud:connect:dropbox']")).toBeVisible();
    await expect(page.locator("[data-key='backup:cloud-restore']")).toHaveCount(0);
  });
});
