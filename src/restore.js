// =========================================================================
// Restoring a backup file — from Settings › Storage, the empty Library, or a
// backup .zip picked or dropped like a book. The restore sheet says what the
// file holds and lets you leave parts out (books — one by one —, progress,
// stats, settings, proofreading); then it shows the restore going, and what
// came back. src/backup.js does the work.
// =========================================================================
import { h, el } from "./dom.js";
import { books } from "./state.js";
import { armOverlay, closeOverlay } from "./router.js";
import { showNoticeSheet } from "./sheets.js";
import { formatBytes } from "./lib/format.js";
import { openBackup, restoreBackup, previewRestore, KIND } from "./backup.js";

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const day = (at) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** A file that is (or may be) a Ream backup rather than a book. */
export const isBackupFile = (f) => /\.zip$/i.test(f?.name || "");

let input = null;
let running = false;
/** The hidden file input backup files are picked with (made once, on first use). */
export function backupInput() {
  input ||= document.body.appendChild(
    h("input", {
      type: "file",
      accept: ".zip,application/zip,application/x-zip-compressed",
      "data-key": "backup:file",
      hidden: true,
      onchange: (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) restoreFromFile(f);
      },
    })
  );
  return input;
}
/** Ask for a backup file, then restore it. */
export const chooseBackupFile = () => backupInput().click();

/** Open a backup file, let the reader choose what comes back, restore it. */
export async function restoreFromFile(file) {
  if (running) return;
  let opened;
  try {
    opened = await openBackup(file);
  } catch (err) {
    await showNoticeSheet("Can’t restore this file", err?.message || String(err));
    return;
  }
  running = true;
  try {
    await restoreSheet(opened);
  } finally {
    running = false;
  }
}

// ---- The sheet ----------------------------------------------------------------
function restoreSheet(opened) {
  const { manifest, file } = opened;
  const p = previewRestore(manifest, books);
  const full = manifest.kind !== KIND.data;
  const choice = { books: true, progress: !!p.progress, stats: !!p.days, settings: p.settings, proof: p.proof };
  const only = new Set(p.books.filter((b) => b.ok).map((b) => b.id));
  let open = false;
  let phase = "choose"; // choose → working → done
  let pct = 0;

  const card = el.restoreCard;
  const put = (...nodes) => card.append(...nodes.filter(Boolean));
  return new Promise((resolve) => {
    const hide = () => {
      el.restoreSheet.hidden = true;
      el.restoreScrim.onclick = null;
      card.innerHTML = "";
      resolve();
    };

    const meta = [
      manifest.createdAt ? `Made ${day(Date.parse(manifest.createdAt))}` : "A Ream backup",
      full ? "Everything" : "Reading only",
      formatBytes(file?.size) || null,
    ]
      .filter(Boolean)
      .join(" · ");

    const check = (key, on, label, hint, { disabled = false, extra = null } = {}) =>
      h(
        "label",
        { class: "rs-row" + (disabled ? " is-off" : ""), "data-key": `restore:${key}` },
        h("input", {
          type: "checkbox",
          class: "rs-check",
          checked: on && !disabled,
          disabled,
          onchange: (e) => {
            choice[key] = e.target.checked;
            paint();
          },
        }),
        h("span", { class: "rs-row__text" }, h("span", { class: "rs-row__label" }, label), hint ? h("span", { class: "rs-row__hint" }, hint) : null),
        extra
      );

    const bookRows = () =>
      p.books.map((b) =>
        h(
          "label",
          { class: "rs-book" + (b.ok ? "" : " is-off"), "data-book": b.id },
          h("input", {
            type: "checkbox",
            class: "rs-check",
            checked: b.ok && only.has(b.id),
            disabled: !b.ok || !choice.books && !choice.progress && !choice.stats,
            onchange: (e) => {
              if (e.target.checked) only.add(b.id);
              else only.delete(b.id);
              paint();
            },
          }),
          h(
            "span",
            { class: "rs-row__text" },
            h("span", { class: "rs-book__title" }, b.title),
            h(
              "span",
              { class: "rs-row__hint" },
              b.ok ? [b.pdf ? "PDF" : null, b.author || null, !b.file ? "uses the copy here" : null].filter(Boolean).join(" · ") || null : "Not here — import it first"
            )
          )
        )
      );

    const nothing = () => !(choice.books || choice.progress || choice.stats) ? !(choice.settings || choice.proof) : !only.size && !(choice.settings || choice.proof);

    function paint() {
      card.innerHTML = "";
      if (phase === "working") {
        put(
          h("h2", { class: "sheet-title", id: "restore-title" }, "Restoring…"),
          h(
            "div",
            { class: "bk-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) },
            h("div", { class: "bk-progress__track" }, h("div", { class: "bk-progress__fill", style: `width:${pct}%` })),
            h("span", { class: "bk-progress__text" }, `${pct} %`)
          ),
          h("p", { class: "rs-foot" }, "Keep Ream open until it’s done.")
        );
        return;
      }
      const readyBooks = p.books.filter((b) => b.ok).length;
      const chosenBooks = [...only].length;
      const booksHint = !p.books.length
        ? "None in this backup"
        : full
          ? `${chosenBooks} of ${p.books.length} · files, covers and details`
          : `${chosenBooks} of ${p.books.length} · details only — the books must be here`;
      const toggle =
        p.books.length > 0
          ? h(
              "button",
              {
                class: "rs-more" + (open ? " is-open" : ""),
                type: "button",
                "aria-expanded": String(open),
                "data-key": "restore:pick-books",
                onclick: (e) => {
                  e.preventDefault();
                  open = !open;
                  paint();
                },
              },
              open ? "Done" : "Choose"
            )
          : null;
      const unavailable = p.books.length - readyBooks;
      put(
        h("h2", { class: "sheet-title", id: "restore-title" }, "Restore this backup?"),
        h("p", { class: "rs-meta", "data-key": "restore:meta" }, meta + (manifest.version ? ` · Ream ${manifest.version}` : "")),
        h(
          "div",
          { class: "rs-list" },
          check("books", choice.books, full ? "Books" : "Book details", booksHint, { disabled: !readyBooks, extra: toggle }),
          open ? h("div", { class: "rs-books" }, bookRows()) : null,
          p.progress ? check("progress", choice.progress, "Reading progress", `Where you are in ${plural(p.progress, "book")}`) : null,
          p.days ? check("stats", choice.stats, "Reading stats", plural(p.days, "day")) : null,
          p.settings ? check("settings", choice.settings, "Settings", "Look, reader and app settings") : null,
          p.proof ? check("proof", choice.proof, "Proofreading", "Your corrections and decisions") : null
        ),
        unavailable
          ? h(
              "p",
              { class: "rs-warn", "data-key": "restore:missing" },
              `${plural(unavailable, "book")} can’t come back: ${unavailable === 1 ? "its file isn’t" : "their files aren’t"} in this backup or here. Import ${unavailable === 1 ? "it" : "them"} first to bring ${unavailable === 1 ? "its" : "their"} reading back.`
            )
          : null,
        h("p", { class: "rs-foot" }, "Anything you leave out stays as it is here. A safety copy is taken first, so this can be undone."),
        h(
          "div",
          { class: "suggest-actions" },
          h("button", { class: "pill-btn", id: "restore-ok", type: "button", disabled: nothing(), onclick: go }, "Restore"),
          h("button", { class: "text-btn", id: "restore-cancel", type: "button", onclick: () => closeOverlay() }, "Cancel")
        )
      );
    }

    async function go() {
      phase = "working";
      pct = 0;
      el.restoreScrim.onclick = null; // no dismissing it halfway
      paint();
      let result;
      try {
        result = await restoreBackup(opened, {
          choice: { ...choice, only },
          onProgress: (f) => {
            const next = Math.min(100, Math.round(f * 100));
            if (next === pct) return;
            pct = next;
            const fill = card.querySelector(".bk-progress__fill");
            if (fill) fill.style.width = `${pct}%`;
            const text = card.querySelector(".bk-progress__text");
            if (text) text.textContent = `${pct} %`;
          },
        });
      } catch (err) {
        console.warn("Restore:", err);
        closeOverlay(() => showNoticeSheet("The backup wasn’t restored", `${err?.message || err} Your library is as it was.`));
        return;
      }
      phase = "done";
      card.innerHTML = "";
      const parts = [
        choice.books && result.books ? plural(result.books, "book") : null,
        choice.progress && p.progress ? "your progress" : null,
        choice.stats && p.days ? "your reading stats" : null,
        choice.settings && p.settings ? "your settings" : null,
        choice.proof && p.proof ? "your proofreading" : null,
      ].filter(Boolean);
      const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] || "nothing";
      const skipped = result.skipped?.length
        ? ` ${plural(result.skipped.length, "book")} couldn’t come back (${result.skipped.slice(0, 3).join(", ")}${result.skipped.length > 3 ? "…" : ""}): import ${result.skipped.length === 1 ? "it" : "them"}, then restore again.`
        : "";
      if (el.restoreSheet.hidden) return location.reload(); // dismissed halfway: nothing left to show
      put(
        h("h2", { class: "sheet-title", id: "restore-title" }, "Restored"),
        h("p", { class: "suggest-body", id: "restore-body" }, `Back: ${list}.${skipped} Ream now reloads.`),
        h(
          "div",
          { class: "suggest-actions" },
          h("button", { class: "pill-btn", id: "restore-ok", type: "button", onclick: () => location.reload() }, "Reload")
        )
      );
    }

    paint();
    el.restoreSheet.hidden = false;
    armOverlay(() => {
      if (phase === "done") location.reload();
      hide();
    });
    el.restoreScrim.onclick = () => phase === "choose" && closeOverlay();
  });
}
