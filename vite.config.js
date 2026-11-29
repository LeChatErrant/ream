import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// A build identity, baked in at build time and exposed to the app as
// __APP_VERSION__ (shown in the Library footer). There is no browser API that
// tells you "which version am I" — you stamp it yourself. package.json version
// + the commit SHA makes a deployed build traceable back to an exact point in
// history; since every deploy bumps the version (new commit → new SHA), the
// string also changes each release, so sw.js changes and the browser updates.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url)));
const shortSha = (() => {
  // In CI the deployed commit is in GITHUB_SHA; locally, ask git.
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "local";
  }
})();
const APP_VERSION = `${pkg.version} · ${shortSha}`;

// base "./" keeps asset URLs relative so the built app works from any path
// (local file host, GitHub Pages subpath, etc.). host: true exposes the dev
// server on the LAN so you can open it from your phone on the same WiFi.
export default defineConfig({
  base: "./",
  server: { host: true },
  // Expose the build identity to the app (see APP_VERSION above).
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  plugins: [
    VitePWA({
      // Ship a service worker that precaches the whole app shell (JS, CSS,
      // HTML, the reading fonts and icon), so once the app has loaded on
      // the phone it opens and reads with no network at all -- Mac off, WiFi
      // off, on the train. Your own books never touch the network either way:
      // they are read locally and kept in IndexedDB.
      // "prompt", not "autoUpdate": a newly-installed version must WAIT rather
      // than swap itself in mid-read. The app registers the worker itself (via
      // the virtual:pwa-register module in main.js) and shows an update banner,
      // so we suppress the plugin's own auto-injected registration script.
      registerType: "prompt",
      injectRegister: false,
      includeAssets: ["icon.svg", "*.png", "fonts/*.woff2"],
      workbox: {
        // Precache every built asset plus the fonts (and PDF.js's worker, an
        // .mjs, so PDFs open offline too).
        globPatterns: ["**/*.{js,mjs,css,html,svg,png,ttf,woff2}"],
        // The dev-seed books (public/seed/*.epub) are a large, dev-only fixture
        // fetched on demand by a hidden long-press — never precache them.
        globIgnores: ["**/seed/**"],
        // Serve index.html for any navigation request while offline (SPA).
        navigateFallback: "index.html",
        // Fonts/epub can exceed the default 2 MiB precache cap.
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        // The Share target's POST handler (public/share-target.js) — see
        // share_target below.
        importScripts: ["share-target.js"],
      },
      manifest: {
        name: "Ream",
        short_name: "Ream",
        description: "A private, offline EPUB (and PDF) reader for long web novels.",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#1a1e27",
        theme_color: "#1a1e27",
        // Generated from the mark by `npm run icons` (scripts/icons.mjs).
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        // "Open with" — the installed app is offered for .epub / .pdf files;
        // the file reaches the app through window.launchQueue (src/launch.js).
        file_handlers: [
          {
            action: "./",
            accept: {
              "application/epub+zip": [".epub"],
              "application/pdf": [".pdf"],
            },
          },
        ],
        // A file opened while Ream is already running goes to that window
        // (its launchQueue) rather than reloading it or opening a second one.
        launch_handler: { client_mode: ["focus-existing", "auto"] },
        // "Share" — Ream in the Share sheet for epubs and PDFs. The POST is
        // caught by the service worker (public/share-target.js), which parks
        // the files and redirects to ./?shared=1 (src/launch.js).
        share_target: {
          action: "./share-target",
          method: "POST",
          enctype: "multipart/form-data",
          params: {
            files: [{ name: "books", accept: ["application/epub+zip", "application/pdf", ".epub", ".pdf"] }],
          },
        },
      },
    }),
  ],
});
