import { describe, expect, it } from "vitest";
import {
  ARTIFACT_STATUS_ROOT,
  DISPLAYED_ARTIFACT_STATUS,
} from "./artifact-status.ts";
import {
  ARTIFACT_STATUS_ROOT_RANK,
  artifactStatusRootRank,
  artifactStatusRootRankOrNull,
} from "./artifact-status-rank.ts";

describe("ARTIFACT_STATUS_ROOT_RANK", () => {
  it("ranks every displayed status, so a new root cannot silently rank as unknown", () => {
    for (const status of Object.values(DISPLAYED_ARTIFACT_STATUS)) {
      expect(ARTIFACT_STATUS_ROOT_RANK[status]).toBeTypeOf("number");
    }
    expect(Object.keys(ARTIFACT_STATUS_ROOT_RANK)).toHaveLength(
      Object.values(DISPLAYED_ARTIFACT_STATUS).length
    );
  });

  it("orders the five roots as ISS-9432 declares them, todo through canceled", () => {
    const ranks = [
      ARTIFACT_STATUS_ROOT.Todo,
      ARTIFACT_STATUS_ROOT.InProgress,
      ARTIFACT_STATUS_ROOT.InReview,
      ARTIFACT_STATUS_ROOT.Done,
      ARTIFACT_STATUS_ROOT.Canceled,
    ].map((root) => ARTIFACT_STATUS_ROOT_RANK[root]);

    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks).size).toBe(ranks.length);
  });

  it("ranks unknown after every real root", () => {
    const unknownRank =
      ARTIFACT_STATUS_ROOT_RANK[DISPLAYED_ARTIFACT_STATUS.Unknown];

    for (const root of Object.values(ARTIFACT_STATUS_ROOT)) {
      expect(ARTIFACT_STATUS_ROOT_RANK[root]).toBeLessThan(unknownRank);
    }
  });
});

describe("artifactStatusRootRank", () => {
  it("ranks an unrecognized value and a nullish one with unknown", () => {
    const unknownRank =
      ARTIFACT_STATUS_ROOT_RANK[DISPLAYED_ARTIFACT_STATUS.Unknown];

    expect(artifactStatusRootRank("not-a-root")).toBe(unknownRank);
    expect(artifactStatusRootRank(null)).toBe(unknownRank);
    expect(artifactStatusRootRank(undefined)).toBe(unknownRank);
    expect(artifactStatusRootRank("")).toBe(unknownRank);
  });

  it("does not read an inherited key as a rank", () => {
    expect(artifactStatusRootRank("__proto__")).toBe(
      ARTIFACT_STATUS_ROOT_RANK[DISPLAYED_ARTIFACT_STATUS.Unknown]
    );
    expect(artifactStatusRootRank("constructor")).toBe(
      ARTIFACT_STATUS_ROOT_RANK[DISPLAYED_ARTIFACT_STATUS.Unknown]
    );
  });
});

describe("artifactStatusRootRankOrNull", () => {
  it("reports unknown as null so a comparator can park it before applying direction", () => {
    expect(
      artifactStatusRootRankOrNull(DISPLAYED_ARTIFACT_STATUS.Unknown)
    ).toBe(null);
    expect(artifactStatusRootRankOrNull("not-a-root")).toBe(null);
    expect(artifactStatusRootRankOrNull(null)).toBe(null);
  });

  it("reports a real root as its rank", () => {
    for (const root of Object.values(ARTIFACT_STATUS_ROOT)) {
      expect(artifactStatusRootRankOrNull(root)).toBe(
        ARTIFACT_STATUS_ROOT_RANK[root]
      );
    }
  });

  it("keeps unknown last on ascending AND descending through a nulls-last comparator", () => {
    const compare = (
      a: string | null,
      b: string | null,
      direction: "asc" | "desc"
    ) => {
      const left = artifactStatusRootRankOrNull(a);
      const right = artifactStatusRootRankOrNull(b);
      if (left === null && right === null) {
        return 0;
      }
      if (left === null) {
        return 1;
      }
      if (right === null) {
        return -1;
      }
      return direction === "asc" ? left - right : right - left;
    };

    for (const direction of ["asc", "desc"] as const) {
      expect(
        compare(ARTIFACT_STATUS_ROOT.Todo, "not-a-root", direction)
      ).toBeLessThan(0);
      expect(
        compare("not-a-root", ARTIFACT_STATUS_ROOT.Canceled, direction)
      ).toBeGreaterThan(0);
    }
  });
});
