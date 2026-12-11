import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS } from "../src/shared/feature-flags.js";
import { REGISTRY_MEMBERSHIP_WITNESS } from "./feature-flags-registry-membership-witness.js";

describe("feature flag registry composition (ISS-7431)", () => {
  it("registers every witnessed flag exactly once", () => {
    expect(new Set(FEATURE_FLAGS.map((flag) => flag.key))).toEqual(
      new Set(REGISTRY_MEMBERSHIP_WITNESS)
    );
  });

  it("keeps the registry free of duplicate keys after composing four modules", () => {
    const keys = FEATURE_FLAGS.map((flag) => flag.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
