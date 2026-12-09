import { describe, expect, it } from "vitest";
import { isLocEnriched } from "./loc-per-dollar";

describe("isLocEnriched", () => {
  it("requires BOTH line counts (AND, not OR)", () => {
    expect(isLocEnriched({ additions: 10, deletions: 5 })).toBe(true);
    expect(isLocEnriched({ additions: 0, deletions: 0 })).toBe(true);
    expect(isLocEnriched({ additions: 10, deletions: null })).toBe(false);
    expect(isLocEnriched({ additions: null, deletions: 5 })).toBe(false);
    expect(isLocEnriched({ additions: null, deletions: null })).toBe(false);
  });
});
