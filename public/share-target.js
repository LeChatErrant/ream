// Ream's Share target, pulled into the generated service worker through
// workbox `importScripts` (vite.config.js). The manifest's `share_target` makes
// the phone POST shared files to ./share-target as a multipart form; there is
// no server to receive it, so the worker catches the POST, parks the files in a
// cache and redirects to the app, which takes them from there (src/launch.js).
const SHARE_CACHE = "ream-shared-files"; // must match src/launch.js

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "POST") return;
  const target = new URL("./share-target", self.registration.scope);
  if (new URL(request.url).pathname !== target.pathname) return;

  event.respondWith(
    (async () => {
      try {
        const form = await request.formData();
        const files = form.getAll("books").filter((f) => typeof f === "object" && f && "size" in f);
        const cache = await caches.open(SHARE_CACHE);
        for (const key of await cache.keys()) await cache.delete(key);
        await Promise.all(
          files.map((f, i) =>
            cache.put(
              new Request(new URL(`./__shared__/${i}`, self.registration.scope).href),
              new Response(f, {
                headers: {
                  "content-type": f.type || "application/octet-stream",
                  "x-file-name": encodeURIComponent(f.name || ""),
                },
              })
            )
          )
        );
      } catch (err) {
        console.warn("Share target: could not keep the shared files", err);
      }
      return Response.redirect(new URL("./?shared=1", self.registration.scope).href, 303);
    })()
  );
});
