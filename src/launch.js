// =========================================================================
// Books handed to Ream by another app on the phone (or the computer), through
// the two doors the web app manifest opens (vite.config.js):
//
//   Open with — `file_handlers`. The OS lists Ream for .epub / .pdf files and
//     launches it with the file in `window.launchQueue`.
//   Share     — `share_target`. Ream sits in the Share sheet; the share arrives
//     as a POST that the service worker catches (public/share-target.js),
//     parks in a cache and answers with a redirect to `./?shared=1`.
//
// Either way the files go through the normal import, with `open`: one book is
// opened in the reader, and a file already on the shelf just reopens.
// =========================================================================
import { importFiles } from "./import.js";

// Must match public/share-target.js.
const SHARE_CACHE = "ream-shared-files";

// Files the service worker parked from a Share, as File objects (and the cache
// emptied, so a later reload doesn't import them twice).
async function takeSharedFiles() {
  if (!("caches" in window)) return [];
  try {
    const cache = await caches.open(SHARE_CACHE);
    const files = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (res) {
        const name = decodeURIComponent(res.headers.get("x-file-name") || "") || "Shared book";
        files.push(new File([await res.blob()], name, { type: res.headers.get("content-type") || "" }));
      }
      await cache.delete(req);
    }
    return files;
  } catch (err) {
    console.warn("Could not read the shared files:", err);
    return [];
  }
}

// Whether this load is the landing of a Share. The marker is taken off the
// address straight away, so neither a reload nor Back repeats the import.
export function consumeShareMarker() {
  const url = new URL(location.href);
  if (!url.searchParams.has("shared")) return false;
  url.searchParams.delete("shared");
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  return true;
}

// Called once the library has loaded. `shared` is consumeShareMarker()'s answer,
// read before the first route is drawn.
export async function receiveOutsideBooks(shared) {
  // Open with: the queue holds the launch that started the app, and every later
  // one while it is open (launch_handler focus-existing).
  if ("launchQueue" in window) {
    window.launchQueue.setConsumer(async (params) => {
      if (!params?.files?.length) return;
      try {
        const files = await Promise.all(params.files.map((h) => h.getFile()));
        await importFiles(files, { open: true });
      } catch (err) {
        console.warn("Could not open the launched files:", err);
      }
    });
  }
  if (shared) {
    const files = await takeSharedFiles();
    if (files.length) await importFiles(files, { open: true });
  }
}
