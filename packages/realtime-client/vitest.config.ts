import { pinnedReporters, resolveLaneWorkers } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
  },
});
