import { createRequire } from "node:module";
import path from "node:path";
import {
  automaticJsx,
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import { configDefaults, defineConfig } from "vitest/config";
import { FORKS_ONLY_FILES } from "./vitest.forks-only-files";

const forksOnlyFiles = Object.keys(FORKS_ONLY_FILES);

const cjsEntryAliases = [
  {
    find: /^react-day-picker$/,
    replacement: createRequire(
      path.resolve(import.meta.dirname, "../design-system/package.json")
    ).resolve("react-day-picker"),
  },
];

export default defineConfig({
  oxc: automaticJsx(),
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
    vmMemoryLimit: "1GB",
    projects: [
      {
        extends: true,
        test: {
          name: "vm",
          pool: "vmThreads",
          exclude: [...configDefaults.exclude, ...forksOnlyFiles],
        },
      },
      {
        extends: true,
        test: {
          name: "forks-only",
          pool: "forks",
          alias: cjsEntryAliases,
          include: forksOnlyFiles,
        },
      },
    ],
  },
  resolve: {
    alias: {
      "@repo/cost": path.resolve(import.meta.dirname, "../cost/src"),
      "@repo/design-system": path.resolve(
        import.meta.dirname,
        "../design-system"
      ),
      "@closedloop-ai/design-system": path.resolve(
        import.meta.dirname,
        "../design-system"
      ),
      "@repo/loops-api": path.resolve(import.meta.dirname, "../loops-api/src"),
      "@closedloop-ai/loops-api": path.resolve(
        import.meta.dirname,
        "../loops-api/src"
      ),
      "@closedloop-ai/shared-platform": path.resolve(
        import.meta.dirname,
        "../shared-platform/src"
      ),
      "@repo/shared-platform": path.resolve(
        import.meta.dirname,
        "../shared-platform/src"
      ),
      "@repo/document-schema": path.resolve(
        import.meta.dirname,
        "../document-schema/src"
      ),
      "@repo/realtime-client": path.resolve(
        import.meta.dirname,
        "../realtime-client/src"
      ),
      "@repo/realtime-contract": path.resolve(
        import.meta.dirname,
        "../realtime-contract/src"
      ),
      "@repo": path.resolve(import.meta.dirname, ".."),
    },
  },
});
