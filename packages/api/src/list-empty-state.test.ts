import { describe, expect, it } from "vitest";
import { deriveListEmptyReason, ListEmptyReason } from "./list-empty-state";

describe("deriveListEmptyReason (FEA-4181)", () => {
  it("classifies an errored/unhydrated read as Unavailable, above every other signal", () => {
    expect(
      deriveListEmptyReason({
        isUnavailable: true,
        hasActiveFilters: true,
      })
    ).toBe(ListEmptyReason.Unavailable);

    expect(
      deriveListEmptyReason({
        isUnavailable: true,
        hasActiveFilters: false,
      })
    ).toBe(ListEmptyReason.Unavailable);
  });

  it("classifies a successful zero-row read with an active filter as Filtered", () => {
    expect(
      deriveListEmptyReason({
        isUnavailable: false,
        hasActiveFilters: true,
      })
    ).toBe(ListEmptyReason.Filtered);
  });

  it("classifies a hydrated, unfiltered, empty scope as genuinely Empty", () => {
    expect(
      deriveListEmptyReason({
        isUnavailable: false,
        hasActiveFilters: false,
      })
    ).toBe(ListEmptyReason.Empty);
  });
});
