import path from "node:path";
import {
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import { configDefaults, defineConfig } from "vitest/config";
import { FORKS_ONLY_FILES } from "./vitest.forks-only-files";

const forksOnlyFiles = Object.keys(FORKS_ONLY_FILES);

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
    globals: true,
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "http://localhost",
      },
    },
    setupFiles: ["./vitest.setup.ts"],
    passWithNoTests: false,
    vmMemoryLimit: "2GB",
    projects: [
      {
        extends: true,
        test: {
          name: "vm",
          pool: "vmThreads",
          include: ["**/*.test.{ts,tsx}"],
          exclude: [...configDefaults.exclude, ...forksOnlyFiles],
        },
      },
      {
        extends: true,
        test: {
          name: "forks-only",
          pool: "forks",
          include: forksOnlyFiles,
        },
      },
    ],
  },
  resolve: {
    alias: {
      "@repo/design-system": path.resolve(import.meta.dirname),
      "@closedloop-ai/design-system": path.resolve(import.meta.dirname),
    },
  },
});
