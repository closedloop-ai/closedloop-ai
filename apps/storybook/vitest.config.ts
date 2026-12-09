import path from "node:path";
import {
  automaticJsx,
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import {
  defineConfig,
  type TestProjectInlineConfiguration,
} from "vitest/config";
import { storybookModuleAliases } from "./.storybook/module-aliases";
import { STORYBOOK_BROWSER_EXCLUSIONS } from "./storybook-browser-exclusions";

const repoRoot = path.resolve(import.meta.dirname, "../..");

const STORYBOOK_BROWSER_LANE =
  process.env.VITEST_STORYBOOK === "true" ||
  process.env.STORYBOOK_BROWSER_TESTS === "1";

const storybookBrowserProject = (): TestProjectInlineConfiguration => ({
  resolve: {
    alias: {
      "@vitest/browser/context": "vitest/browser",
    },
  },
  plugins: [
    storybookTest({
      configDir: path.join(import.meta.dirname, ".storybook"),
    }),
  ],
  test: {
    exclude: [...STORYBOOK_BROWSER_EXCLUSIONS],
    setupFiles: ["./vitest.browser-setup.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      viewport: { width: 1280, height: 720 },
      instances: [{ browser: "chromium" }],
    },
  },
});

const storybookBrowserConfig = () =>
  defineConfig({
    test: {
      reporters: pinnedReporters(),
      projects: [storybookBrowserProject()],
    },
  });

const jsdomConfig = defineConfig({
  oxc: automaticJsx(),
  // Storybook builder was webpack-based and never exercised that path — the
  css: {
    postcss: {
      plugins: [],
    },
  },
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
    globals: true,
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
  },
  resolve: {
    alias: {
      ...storybookModuleAliases(repoRoot),
      "@posthog/next": path.resolve(
        repoRoot,
        "apps/app/vitest-mocks/posthog-next.tsx"
      ),
    },
  },
});

export default STORYBOOK_BROWSER_LANE ? storybookBrowserConfig() : jsdomConfig;
