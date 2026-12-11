import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PERF_TEST_TIMEOUT_MS = 45 * 60_000;

const PERF_EXPECT_TIMEOUT_MS = 30_000;

export default defineConfig({
  testDir: path.join(__dirname, "test/perf"),
  timeout: PERF_TEST_TIMEOUT_MS,
  outputDir: path.resolve(__dirname, "../../.perf/playwright-desktop"),
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  expect: {
    timeout: PERF_EXPECT_TIMEOUT_MS,
  },
  projects: [
    {
      name: "electron-perf",
      testMatch: /.*\.perf\.ts/,
    },
  ],
});
