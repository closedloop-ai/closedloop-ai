import { describe, expect, it } from "vitest";
import {
  CacheConvergence,
  type CacheConvergenceContract,
  type CacheConvergenceRule,
  convergingPrefixes,
  coveringPrefixes,
  excludedFamilies,
  isQueryKeyPrefixOf,
} from "../list-cache-convergence";

const LIST_FAMILY_NAME_PATTERN = /"list"/;
const COVERED_BY_CHAIN_PATTERN = /is not a prefix family/;
const COVERED_BY_ROOT_PATTERN = /namespace root/;

const sampleKeys = {
  all: ["sample"] as const,
  lists: () => ["sample", "list"] as const,
  list: (scope: string) => ["sample", "list", scope] as const,
  details: () => ["sample", "detail"] as const,
  archiveRoot: () => ["sample", "archive"] as const,
};

const sampleContract: CacheConvergenceContract<typeof sampleKeys> = {
  all: { prefix: CacheConvergence.Root },
  lists: { prefix: CacheConvergence.Always },
  list: { coveredBy: "lists" },
  details: { prefix: CacheConvergence.BroadOnly },
  archiveRoot: {
    prefix: CacheConvergence.Excluded,
    reason: "immutable once written",
  },
};

describe("isQueryKeyPrefixOf", () => {
  it("matches a key that begins with the prefix", () => {
    expect(isQueryKeyPrefixOf(["a", "b"], ["a", "b", "c"])).toBe(true);
  });

  it("matches a key equal to the prefix", () => {
    expect(isQueryKeyPrefixOf(["a", "b"], ["a", "b"])).toBe(true);
  });

  it("rejects a key whose segments diverge from the prefix", () => {
    expect(isQueryKeyPrefixOf(["a", "b"], ["a", "z", "b"])).toBe(false);
  });

  it("rejects a key shorter than the prefix", () => {
    expect(isQueryKeyPrefixOf(["a", "b"], ["a"])).toBe(false);
  });

  it("rejects a reordered key that still holds every segment", () => {
    expect(isQueryKeyPrefixOf(["sample", "list"], ["list", "sample"])).toBe(
      false
    );
  });
});

describe("convergingPrefixes", () => {
  it("returns only the families classified as always converging", () => {
    expect(
      convergingPrefixes(sampleKeys, sampleContract, CacheConvergence.Always)
    ).toEqual([["sample", "list"]]);
  });

  it("returns only the families classified as broad-only", () => {
    expect(
      convergingPrefixes(sampleKeys, sampleContract, CacheConvergence.BroadOnly)
    ).toEqual([["sample", "detail"]]);
  });

  it("omits root, excluded, and covered-by families from both sets", () => {
    const always = convergingPrefixes(
      sampleKeys,
      sampleContract,
      CacheConvergence.Always
    );
    const broad = convergingPrefixes(
      sampleKeys,
      sampleContract,
      CacheConvergence.BroadOnly
    );
    const emitted = [...always, ...broad];

    expect(emitted).not.toContainEqual(["sample"]);
    expect(emitted).not.toContainEqual(["sample", "archive"]);
  });

  it("returns a stable resolution for a repeated call", () => {
    const first = convergingPrefixes(
      sampleKeys,
      sampleContract,
      CacheConvergence.Always
    );

    expect(
      convergingPrefixes(sampleKeys, sampleContract, CacheConvergence.Always)
    ).toBe(first);
  });

  it("keeps each disposition's resolution separate under one contract", () => {
    const always = convergingPrefixes(
      sampleKeys,
      sampleContract,
      CacheConvergence.Always
    );
    const broad = convergingPrefixes(
      sampleKeys,
      sampleContract,
      CacheConvergence.BroadOnly
    );

    expect(always).toEqual([["sample", "list"]]);
    expect(broad).toEqual([["sample", "detail"]]);
  });

  it("caches nothing when a family fails to resolve, so every call fails alike", () => {
    const badKeys = { lists: (scope: string) => ["k", scope] as const };
    const badContract: CacheConvergenceContract<typeof badKeys> = {
      lists: { prefix: CacheConvergence.Always },
    };

    expect(() =>
      convergingPrefixes(badKeys, badContract, CacheConvergence.Always)
    ).toThrow();
    expect(() =>
      convergingPrefixes(badKeys, badContract, CacheConvergence.Always)
    ).toThrow();
  });

  it("resolves a raw key array as well as a zero-argument factory", () => {
    const rawKeys = { rootArray: ["raw"] as const };
    const rawContract: CacheConvergenceContract<typeof rawKeys> = {
      rootArray: { prefix: CacheConvergence.Always },
    };

    expect(
      convergingPrefixes(rawKeys, rawContract, CacheConvergence.Always)
    ).toEqual([["raw"]]);
  });

  it("throws naming the family when a prefix classification cannot address a subtree", () => {
    const badContract = {
      ...sampleContract,
      list: { prefix: CacheConvergence.Always },
    } as CacheConvergenceContract<typeof sampleKeys>;

    expect(() =>
      convergingPrefixes(sampleKeys, badContract, CacheConvergence.Always)
    ).toThrow(LIST_FAMILY_NAME_PATTERN);
  });
});

describe("coveringPrefixes", () => {
  it("resolves each covered family to the prefix its rule names", () => {
    expect([...coveringPrefixes(sampleKeys, sampleContract)]).toEqual([
      ["list", ["sample", "list"]],
    ]);
  });

  it("throws when a coveredBy names a family that is not a prefix", () => {
    const chained = {
      ...sampleContract,
      details: { coveredBy: "list" },
    } as unknown as Record<string, CacheConvergenceRule>;

    expect(() => coveringPrefixes(sampleKeys, chained)).toThrow(
      COVERED_BY_CHAIN_PATTERN
    );
  });

  it("throws when a coveredBy names the namespace root", () => {
    const ontoRoot = {
      ...sampleContract,
      list: { coveredBy: "all" },
    } as unknown as Record<string, CacheConvergenceRule>;

    expect(() => coveringPrefixes(sampleKeys, ontoRoot)).toThrow(
      COVERED_BY_ROOT_PATTERN
    );
  });

  it("accepts a coveredBy that names an excluded family", () => {
    const ontoExcluded = {
      ...sampleContract,
      list: { coveredBy: "archiveRoot" },
    } as unknown as Record<string, CacheConvergenceRule>;

    expect(() => coveringPrefixes(sampleKeys, ontoExcluded)).not.toThrow();
    expect(coveringPrefixes(sampleKeys, ontoExcluded).get("list")).toEqual([
      "sample",
      "archive",
    ]);
  });
});

describe("excludedFamilies", () => {
  it("reports each excluded family with its recorded reason", () => {
    expect([...excludedFamilies(sampleContract)]).toEqual([
      ["archiveRoot", "immutable once written"],
    ]);
  });

  it("reports nothing when no family is excluded", () => {
    const keys = { lists: () => ["k", "list"] as const };
    const contract: CacheConvergenceContract<typeof keys> = {
      lists: { prefix: CacheConvergence.Always },
    };

    expect(excludedFamilies(contract).size).toBe(0);
  });
});
