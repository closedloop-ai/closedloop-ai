import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import {
  selectionFromEnv,
  shardFromEnv,
  workersFromEnv,
} from "./test/e2e-selection.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  testDir: path.join(__dirname, "test/e2e"),
  globalSetup: path.join(__dirname, "test/e2e/helpers/dock-free-electron.ts"),
  grep: selectionFromEnv(),
  shard: shardFromEnv(),
  timeout: 60_000,
  outputDir: path.join(__dirname, "test-results-e2e"),
  retries: process.env.CI ? 1 : 0,
  workers: workersFromEnv(),
  reporter: [
    ["list"],
    ["html", { outputFolder: path.join(__dirname, "playwright-report-e2e") }],
    [
      "json",
      {
        outputFile: path.join(
          __dirname,
          "playwright-report-e2e",
          "results.json"
        ),
      },
    ],
    [
      path.join(__dirname, "scripts", "dd-quarantine-reporter.ts"),
      {
        outputDir: path.join(__dirname, "playwright-report-e2e"),
      },
    ],
  ],
  expect: {
    timeout: process.env.CI ? 15_000 : 8000,
  },
  projects: [
    {
      name: "electron",
      testMatch: /.*\.spec\.ts/,
    },
  ],
});
