import { GitHubPRState } from "@repo/api/src/types/github-status";
import { describe, expect, it } from "vitest";
import {
  countPrLifecycle,
  derivePrLifecycle,
  PrLifecycle,
  type PrLifecycleCounts,
} from "./branch-lifecycle-count.ts";

type ClassifiableBranch = {
  prState: GitHubPRState | null;
  mergedAt: Date | string | null;
};

const MERGE_EVIDENCE = "2026-08-03T17:07:41.797Z";

const EXPECTED_LIFECYCLE: Record<
  GitHubPRState,
  { withMergeEvidence: PrLifecycle; withoutMergeEvidence: PrLifecycle }
> = {
  [GitHubPRState.Open]: {
    withMergeEvidence: PrLifecycle.Merged,
    withoutMergeEvidence: PrLifecycle.Active,
  },
  [GitHubPRState.Merged]: {
    withMergeEvidence: PrLifecycle.Merged,
    withoutMergeEvidence: PrLifecycle.Merged,
  },
  [GitHubPRState.Closed]: {
    withMergeEvidence: PrLifecycle.Merged,
    withoutMergeEvidence: PrLifecycle.Closed,
  },
};

function everyClassifiableCell(): ClassifiableBranch[] {
  return Object.values(GitHubPRState).flatMap((prState) => [
    { prState, mergedAt: MERGE_EVIDENCE },
    { prState, mergedAt: null },
  ]);
}

function bucketTotal(counts: PrLifecycleCounts): number {
  return Object.values(counts).reduce((total, count) => total + count, 0);
}

describe("ISS-4503 invariant: mutually exclusive classifications do not overlap", () => {
  it("puts each state-and-merge-evidence pair in exactly one bucket", () => {
    for (const prState of Object.values(GitHubPRState)) {
      const expected = EXPECTED_LIFECYCLE[prState];
      expect(derivePrLifecycle({ prState, mergedAt: MERGE_EVIDENCE })).toBe(
        expected.withMergeEvidence
      );
      expect(derivePrLifecycle({ prState, mergedAt: null })).toBe(
        expected.withoutMergeEvidence
      );
    }
  });

  it("spends each branch of the full cross-product on one bucket and no more", () => {
    const corpus = everyClassifiableCell();
    const counts = countPrLifecycle(corpus);

    expect(corpus).toHaveLength(6);
    expect(bucketTotal(counts)).toBe(corpus.length);
    expect(counts).toEqual({ active: 1, merged: 4, closed: 1 });
  });

  it("leaves a branch with no connected PR out of every bucket", () => {
    const counts = countPrLifecycle([
      { prState: null, mergedAt: null },
      { prState: null, mergedAt: null },
    ]);

    expect(counts).toEqual({ active: 0, merged: 0, closed: 0 });
  });
});

describe("ISS-4503 invariant: no count exceeds its parent population", () => {
  const staleOpenButMerged: ClassifiableBranch[] = [
    { prState: GitHubPRState.Open, mergedAt: MERGE_EVIDENCE },
    { prState: GitHubPRState.Open, mergedAt: MERGE_EVIDENCE },
    { prState: GitHubPRState.Open, mergedAt: MERGE_EVIDENCE },
  ];

  it("holds merged at the population size and active at zero for a wholly merged corpus", () => {
    const counts = countPrLifecycle(staleOpenButMerged);

    expect(counts).toEqual({ active: 0, merged: 3, closed: 0 });
    expect(counts.merged).toBe(staleOpenButMerged.length);
  });

  it("keeps every bucket and their total within the corpus that produced them", () => {
    const corpus = [
      ...staleOpenButMerged,
      { prState: GitHubPRState.Open, mergedAt: null },
      { prState: GitHubPRState.Closed, mergedAt: null },
      { prState: null, mergedAt: null },
    ];
    const counts = countPrLifecycle(corpus);

    expect(counts.active).toBeLessThanOrEqual(corpus.length);
    expect(counts.merged).toBeLessThanOrEqual(corpus.length);
    expect(counts.closed).toBeLessThanOrEqual(corpus.length);
    expect(bucketTotal(counts)).toBeLessThanOrEqual(corpus.length);
    expect(bucketTotal(counts)).toBe(5);
  });

  it("keeps the merge-rate denominator inside the population it is drawn from", () => {
    const corpus = [
      ...staleOpenButMerged,
      { prState: GitHubPRState.Closed, mergedAt: null },
    ];
    const counts = countPrLifecycle(corpus);
    const decided = counts.merged + counts.closed;

    expect(decided).toBeLessThanOrEqual(corpus.length);
    expect(decided).toBe(4);
  });
});
