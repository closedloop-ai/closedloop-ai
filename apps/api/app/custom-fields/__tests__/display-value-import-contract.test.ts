import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { describe, expect, it } from "vitest";

describe("display-value.ts import contract", () => {
  it("loads and resolves a value with no @repo/database mock present", async () => {
    const module = await import("../display-value");

    expect(
      module.resolveDisplayValue(CustomFieldType.Text, "cached", [], [])
    ).toBe("cached");
    expect(module.MULTI_VALUE_DISPLAY_SEPARATOR).toBe(", ");
  });
});
