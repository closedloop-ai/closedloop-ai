import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import {
  automaticJsx,
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

const SHIPPED_POSTHOG_JS = createRequire(
  createRequire(import.meta.url).resolve("@posthog/next")
).resolve("posthog-js");

const SHIPPED_POSTHOG_JS_REACT = join(dirname(SHIPPED_POSTHOG_JS), "../react");

export default defineConfig({
  resolve: {
    alias: [
      { find: /^posthog-js$/, replacement: SHIPPED_POSTHOG_JS },
      {
        find: /^posthog-js\/react$/,
        replacement: SHIPPED_POSTHOG_JS_REACT,
      },
    ],
  },
  oxc: automaticJsx(),
  test: {
    server: { deps: { inline: [/@posthog[\\/]next/] } },
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
    globals: true,
    environment: "jsdom",
    setupFiles: ["../typescript-config/vitest-localstorage-setup"],
    include: ["**/*.{test,spec}.?(c|m)[jt]s?(x)"],
    passWithNoTests: false,
  },
});
