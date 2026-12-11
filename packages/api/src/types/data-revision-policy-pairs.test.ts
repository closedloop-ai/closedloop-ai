import { describe, expect, it } from "vitest";
import {
  areDataRevisionPolicyPeers,
  CURRENT_DATA_REVISION_POLICY_PAIR,
  DATA_REVISION_POLICY_PAIRS,
} from "./data-revision-policy-pairs";

describe("data revision policy pairs (ISS-13319)", () => {
  it("keeps every pair installed Desktops stamp", () => {
    expect(DATA_REVISION_POLICY_PAIRS).toContainEqual({
      base: 112,
      attribution: 113,
    });
    expect(DATA_REVISION_POLICY_PAIRS).toContainEqual({
      base: 112,
      attribution: 114,
    });
    expect(DATA_REVISION_POLICY_PAIRS).toContainEqual({
      base: 115,
      attribution: 116,
    });
    expect(DATA_REVISION_POLICY_PAIRS).toContainEqual({
      base: 115,
      attribution: 117,
    });
  });

  it("ends with the pair Desktop stamps today", () => {
    expect(DATA_REVISION_POLICY_PAIRS.at(-1)).toBe(
      CURRENT_DATA_REVISION_POLICY_PAIR
    );
  });

  it("pairs the two revisions of one generation in both directions only", () => {
    const { base, attribution } = CURRENT_DATA_REVISION_POLICY_PAIR;
    expect(areDataRevisionPolicyPeers(base, attribution)).toBe(true);
    expect(areDataRevisionPolicyPeers(attribution, base)).toBe(true);
    expect(areDataRevisionPolicyPeers(base, base)).toBe(false);
    expect(areDataRevisionPolicyPeers(base - 1, base)).toBe(false);
    expect(areDataRevisionPolicyPeers(attribution, attribution + 1)).toBe(
      false
    );
  });

  it("keeps a shared base a peer of each attribution revision but never pairs the two", () => {
    expect(areDataRevisionPolicyPeers(112, 113)).toBe(true);
    expect(areDataRevisionPolicyPeers(112, 114)).toBe(true);
    expect(areDataRevisionPolicyPeers(113, 114)).toBe(false);
    expect(areDataRevisionPolicyPeers(114, 113)).toBe(false);
    expect(areDataRevisionPolicyPeers(115, 117)).toBe(true);
    expect(areDataRevisionPolicyPeers(115, 118)).toBe(true);
    expect(areDataRevisionPolicyPeers(117, 118)).toBe(false);
  });
});
