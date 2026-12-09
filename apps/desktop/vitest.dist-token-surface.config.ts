import { pinnedReporters } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    environment: "node",
    include: [
      "test/attribution-dist.test.ts",
      "test/no-token-surface-dist.test.ts",
    ],
  },
});
