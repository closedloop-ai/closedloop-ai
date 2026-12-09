import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import {
  PRODUCTION_COVERAGE_DIR_ENV,
  positiveIntFromEnv,
  QUALIFICATION_WORKERS_ENV,
} from "./test/coverage-qualification/qualification-env";
import {
  QUALIFICATION_DIR_ENV,
  QUALIFICATION_ROOT_ENV,
} from "./test/e2e/helpers/desktop-e2e-coverage-qualification";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outputDir = path.join(
  __dirname,
  "test-results",
  "coverage-qualification"
);

Reflect.deleteProperty(process.env, PRODUCTION_COVERAGE_DIR_ENV);
const qualificationDir = path.resolve(
  process.env[QUALIFICATION_DIR_ENV] || path.join(outputDir, "qualification")
);
process.env[QUALIFICATION_DIR_ENV] = qualificationDir;
process.env[QUALIFICATION_ROOT_ENV] = path.join(qualificationDir, "root");

export default defineConfig({
  testDir: path.join(__dirname, "test/coverage-qualification"),
  testMatch: "**/*.qual.ts",
  outputDir,
  globalSetup: path.join(
    __dirname,
    "test/coverage-qualification/global-setup.ts"
  ),
  workers: positiveIntFromEnv(process.env, QUALIFICATION_WORKERS_ENV, 1),
  fullyParallel: true,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    [
      path.join(
        __dirname,
        "test/coverage-qualification/qualification-reporter.ts"
      ),
    ],
  ],
});
