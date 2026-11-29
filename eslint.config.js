import js from "@eslint/js";
import globals from "globals";
import prettier from "eslint-config-prettier";

// Flat ESLint config. Recommended rules only, plus a couple of relaxations that
// suit this codebase: unused args prefixed with `_` are intentional (caught
// errors we deliberately swallow), and empty catch blocks are how several
// best-effort paths signal "ignore".
export default [
  // design_handoff*/ are untracked local design archives, not app code.
  {
    ignores: [
      "dist/**",
      "dev-dist/**",
      "node_modules/**",
      "design_handoff*/**",
      "test-results/**",
      "playwright-report/**",
      "e2e/.fixtures/**",
    ],
  },
  js.configs.recommended,
  {
    files: ["src/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.browser, __APP_VERSION__: "readonly" },
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", caughtErrors: "none" }],
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
  {
    files: [
      "vite.config.js",
      "vitest.config.js",
      "playwright.config.js",
      "eslint.config.js",
      "scripts/**/*.mjs",
    ],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
  {
    // Scripts pulled into the service worker (workbox importScripts).
    files: ["public/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: { ...globals.serviceworker },
    },
  },
  {
    files: ["test/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
  {
    // Playwright specs run in Node, but page.evaluate() callbacks run in the page.
    files: ["e2e/**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node, ...globals.browser },
    },
  },
  prettier,
];
