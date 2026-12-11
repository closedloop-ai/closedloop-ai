import { createRequire } from "node:module";
import path from "node:path";
import { automaticJsx, pinnedReporters } from "@repo/vitest-config";
import { configDefaults, defineConfig } from "vitest/config";
import { resolveLaneConcurrency } from "./scripts/node-test-lane-settings.mjs";
import { FORKS_ONLY_FILES } from "./vitest.renderer.forks-only-files";

const here = import.meta.dirname;
const forksOnlyFiles = Object.keys(FORKS_ONLY_FILES);

const cjsEntryAliases = [
  {
    find: /^react-day-picker$/,
    replacement: createRequire(
      path.resolve(here, "../../packages/design-system/package.json")
    ).resolve("react-day-picker"),
  },
];

export default defineConfig({
  oxc: automaticJsx(),
  resolve: {
    alias: {
      "@": path.resolve(here, "src/renderer"),
      "@repo/design-system": path.resolve(here, "../../packages/design-system"),
      "@closedloop-ai/design-system": path.resolve(
        here,
        "../../packages/design-system"
      ),
      // `@closedloop-ai/loops-api/*` exports now resolve to `src/` directly; this alias
      // is kept as an explicit source pin (mirrors the design-system alias
      // above) for renderer components that import loops-api directly (e.g.
      // first-launch-dashboard).
      "@repo/cost": path.resolve(here, "../../packages/cost/src"),
      "@repo/loops-api": path.resolve(here, "../../packages/loops-api/src"),
      "@closedloop-ai/loops-api": path.resolve(
        here,
        "../../packages/loops-api/src"
      ),
      "@repo/api": path.resolve(here, "../../packages/api"),
      "@repo/app": path.resolve(here, "../../packages/app"),
      "@repo/lib": path.resolve(here, "../../packages/lib"),
      "@repo/analytics": path.resolve(here, "../../packages/analytics"),
      "@closedloop-ai/shared-platform": path.resolve(
        here,
        "../../packages/shared-platform/src"
      ),
      "@repo/shared-platform": path.resolve(
        here,
        "../../packages/shared-platform/src"
      ),
    },
  },
  test: {
    alias: cjsEntryAliases,
    reporters: pinnedReporters(),
    globals: true,
    environment: "jsdom",
    setupFiles: [
      path.resolve(
        here,
        "src/renderer/__tests__/renderer-returning-install-setup.ts"
      ),
    ],
    maxWorkers: resolveLaneConcurrency(),
    coverage: {
      enabled: false,
      provider: "v8",
      include: ["src/renderer/**/*.{ts,tsx}"],
      exclude: [
        "src/renderer/**/__tests__/**",
        "src/renderer/**/*.test.{ts,tsx}",
      ],
      reporter: ["json", "json-summary"],
      reportsDirectory: "coverage/renderer",
      reportOnFailure: true,
    },
    vmMemoryLimit: "1GB",
    projects: [
      {
        extends: true,
        test: {
          name: "vm",
          pool: "vmThreads",
          include: ["src/renderer/**/__tests__/**/*.test.{ts,tsx}"],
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
});
