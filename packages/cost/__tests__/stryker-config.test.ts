import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const config = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../stryker.config.json", import.meta.url)),
    "utf8"
  )
) as { mutate: string[]; plugins: string[] };

describe("stryker.config.json", () => {
  it("mutates production source but excludes colocated test files", () => {
    expect(config.mutate).toContain("src/**/*.ts");
    expect(config.mutate).toContain("!src/**/*.test.ts");
  });

  it("names the vitest runner plugin explicitly (pnpm plugin-resolution gotcha)", () => {
    expect(config.plugins).toContain("@stryker-mutator/vitest-runner");
  });
});
