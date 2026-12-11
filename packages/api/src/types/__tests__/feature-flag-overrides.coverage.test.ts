import { describe, expect, it } from "vitest";
import {
  FEATURE_FLAG_OVERRIDES_MAX_ENTRIES,
  isOverridableFeatureFlagKey,
  parseFeatureFlagOverrides,
  RESTRICTION_FEATURE_FLAG_KEYS,
} from "../feature-flag-overrides";
import { ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY } from "../onboarding-sync-improvements-flag";
import { WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY } from "../web-guided-onboarding-required-phases-flag";

describe("isOverridableFeatureFlagKey", () => {
  it("refuses every restriction key", () => {
    for (const key of RESTRICTION_FEATURE_FLAG_KEYS) {
      expect(isOverridableFeatureFlagKey(key)).toBe(false);
    }
    expect(
      RESTRICTION_FEATURE_FLAG_KEYS.has(
        WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY
      )
    ).toBe(true);
  });

  it("holds exactly the two restriction keys", () => {
    expect([...RESTRICTION_FEATURE_FLAG_KEYS]).toEqual([
      WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY,
      ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY,
    ]);
    expect(isOverridableFeatureFlagKey("")).toBe(true);
  });

  it("allows an ordinary key", () => {
    expect(isOverridableFeatureFlagKey("some-flag")).toBe(true);
  });
});

describe("parseFeatureFlagOverrides", () => {
  it("keeps overridable keys with their values", () => {
    expect({ ...parseFeatureFlagOverrides({ a: true, b: false }) }).toEqual({
      a: true,
      b: false,
    });
  });

  it("drops restriction keys and keeps the rest", () => {
    expect({
      ...parseFeatureFlagOverrides({
        [WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY]: false,
        a: true,
      }),
    }).toEqual({ a: true });
  });

  it("returns a prototype-less record", () => {
    const parsed = parseFeatureFlagOverrides({ a: true });
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(Object.getPrototypeOf(parseFeatureFlagOverrides(null))).toBeNull();
  });

  it.each([
    ["null", null],
    ["a string", "{}"],
    ["a non-boolean value", { a: "true" }],
    ["an empty key", { "": true }],
    ["an over-long key", { ["k".repeat(201)]: true }],
  ])("yields no overrides for %s", (_label, value) => {
    expect(Object.keys(parseFeatureFlagOverrides(value))).toEqual([]);
  });

  it("accepts a key at the 200-character limit", () => {
    const key = "k".repeat(200);
    expect(parseFeatureFlagOverrides({ [key]: true })[key]).toBe(true);
  });

  it("accepts exactly the maximum entry count", () => {
    const value = Object.fromEntries(
      Array.from({ length: FEATURE_FLAG_OVERRIDES_MAX_ENTRIES }, (_, index) => [
        `f${index}`,
        true,
      ])
    );
    expect(Object.keys(parseFeatureFlagOverrides(value))).toHaveLength(
      FEATURE_FLAG_OVERRIDES_MAX_ENTRIES
    );
  });

  it("yields nothing when over the maximum entry count", () => {
    const value = Object.fromEntries(
      Array.from(
        { length: FEATURE_FLAG_OVERRIDES_MAX_ENTRIES + 1 },
        (_, index) => [`f${index}`, true]
      )
    );
    expect(Object.keys(parseFeatureFlagOverrides(value))).toEqual([]);
  });
});
