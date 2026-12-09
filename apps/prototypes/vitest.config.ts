import { pinnedReporters, resolveLaneWorkers } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    include: ["scripts/**/*.test.mjs"],
    exclude: ["node_modules/**", ".next/**"],
  },
});
