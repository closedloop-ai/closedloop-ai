import { pinnedReporters, resolveLaneWorkers } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    environment: "node",
    include: ["src/__tests__/**/*.test.ts"],
  },
});
