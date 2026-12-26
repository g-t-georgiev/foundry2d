import { defineConfig } from "@playwright/test";

/**
 * The desktop app's own tests (`vp run test:desktop`, Windows only): they
 * start the built program and drive its windows over WebView2's debugging
 * port. Apart from the site's tests, which need no Rust.
 */
export default defineConfig({
  testDir: "./desktop",
  testMatch: "*.spec.ts",
  workers: 1, // one studio runs at a time
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: { actionTimeout: 10_000 },
});
