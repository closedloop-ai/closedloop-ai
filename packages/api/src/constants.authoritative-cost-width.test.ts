import { describe, expect, it } from "vitest";
import {
  canStoreAuthoritativeCostUsd,
  MAX_AUTHORITATIVE_COST_USD,
} from "./constants";

const ROUNDS_PAST_THE_CEILING =
  MAX_AUTHORITATIVE_COST_USD -
  (Number.EPSILON * MAX_AUTHORITATIVE_COST_USD) / 2;

describe("canStoreAuthoritativeCostUsd", () => {
  it("refuses a figure that only exceeds the column AFTER rounding", () => {
    expect(ROUNDS_PAST_THE_CEILING).toBeLessThan(MAX_AUTHORITATIVE_COST_USD);
    expect(canStoreAuthoritativeCostUsd(ROUNDS_PAST_THE_CEILING)).toBe(false);
  });

  it("accepts the largest figure that still rounds inside the column", () => {
    expect(canStoreAuthoritativeCostUsd(99_999_999.999_999)).toBe(true);
    expect(99_999_999.999_999).toBeLessThan(ROUNDS_PAST_THE_CEILING);
  });

  it("accepts a reported zero, which is a measurement and not an absence", () => {
    expect(canStoreAuthoritativeCostUsd(0)).toBe(true);
  });

  it("refuses non-finite figures", () => {
    expect(canStoreAuthoritativeCostUsd(Number.NaN)).toBe(false);
    expect(canStoreAuthoritativeCostUsd(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it("judges width alone, leaving sign policy to each caller", () => {
    expect(canStoreAuthoritativeCostUsd(-1)).toBe(true);
  });
});
