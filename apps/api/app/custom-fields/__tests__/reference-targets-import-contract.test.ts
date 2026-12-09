import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({ withDb: vi.fn() }));

describe("reference-targets import contract", () => {
  it("loads against a @repo/database mock that exports no enums", async () => {
    const module = await import("../reference-targets");

    expect(typeof module.referenceSourceScope).toBe("function");
    expect(typeof module.isReferenceFieldType).toBe("function");
  });
});
