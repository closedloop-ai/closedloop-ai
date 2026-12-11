import { BranchStatus } from "@repo/api/src/types/branch";
import { describe, expect, it } from "vitest";
import { toBranchFileChangeTotals } from "@/__tests__/support/branches/branch-file-change-totals.test-helpers";
import {
  analyticsPullRequestSize,
  currentFileTotals,
  resolveDetailLoc,
} from "./branch-loc";

const HEAD_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OLD_SHA = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const UNKNOWN_TOTALS = {
  additions: null,
  deletions: null,
  filesChanged: null,
} as const;

describe("analyticsPullRequestSize", () => {
  it("returns additions + deletions for an enriched merged branch", () => {
    expect(
      analyticsPullRequestSize(BranchStatus.Merged, {
        additions: 10,
        deletions: 5,
      })
    ).toBe(15);
  });

  it("returns null for a non-merged branch (excluded from the median)", () => {
    expect(
      analyticsPullRequestSize(BranchStatus.Open, {
        additions: 10,
        deletions: 5,
      })
    ).toBeNull();
  });

  it("returns null when either line count is null (un-enriched, not folded as 0)", () => {
    expect(
      analyticsPullRequestSize(BranchStatus.Merged, {
        additions: 10,
        deletions: null,
      })
    ).toBeNull();
    expect(
      analyticsPullRequestSize(BranchStatus.Merged, {
        additions: null,
        deletions: 5,
      })
    ).toBeNull();
  });
});

describe("resolveDetailLoc", () => {
  it("prefers the enriched branch file-cache over PR diff stats", () => {
    expect(
      resolveDetailLoc(
        { additions: 12, deletions: 8, filesChanged: 2 },
        { additions: 35, deletions: 7, changedFiles: 4 }
      )
    ).toEqual({ additions: 12, deletions: 8, filesChanged: 2 });
  });

  it("backfills from complete PR diff stats when the file cache is un-enriched", () => {
    expect(
      resolveDetailLoc(
        { additions: null, deletions: null, filesChanged: null },
        { additions: 35, deletions: 7, changedFiles: 4 }
      )
    ).toEqual({ additions: 35, deletions: 7, filesChanged: 4 });
  });

  it("backfills from the PR when the file cache is partial (one dimension null)", () => {
    expect(
      resolveDetailLoc(
        { additions: null, deletions: 8, filesChanged: 2 },
        { additions: 35, deletions: 7, changedFiles: 4 }
      )
    ).toEqual({ additions: 35, deletions: 7, filesChanged: 4 });
  });

  it("does not backfill from a partial PR pair (one PR line count null)", () => {
    expect(
      resolveDetailLoc(
        { additions: null, deletions: null, filesChanged: null },
        { additions: 35, deletions: null, changedFiles: 4 }
      )
    ).toEqual({ additions: null, deletions: null, filesChanged: null });
  });

  it("preserves null when neither the file cache nor the PR carry diff stats", () => {
    expect(
      resolveDetailLoc(
        { additions: null, deletions: null, filesChanged: null },
        null
      )
    ).toEqual({ additions: null, deletions: null, filesChanged: null });
  });

  it("falls back to the file-cache filesChanged when the PR omits changedFiles", () => {
    expect(
      resolveDetailLoc(
        { additions: null, deletions: null, filesChanged: 3 },
        { additions: 35, deletions: 7, changedFiles: null }
      )
    ).toEqual({ additions: 35, deletions: 7, filesChanged: 3 });
  });
});

describe("currentFileTotals", () => {
  const changes = toBranchFileChangeTotals(
    [
      { additions: 10, deletions: 5 },
      { additions: 2, deletions: 3 },
    ],
    HEAD_SHA
  );

  it("sums the cache when its head matches the branch head (fresh)", () => {
    expect(currentFileTotals(changes, HEAD_SHA, HEAD_SHA)).toEqual({
      additions: 12,
      deletions: 8,
      filesChanged: 2,
    });
  });

  it("reads as unknown when the cache head is a STALE prior head (old-sha cache)", () => {
    expect(currentFileTotals(changes, OLD_SHA, HEAD_SHA)).toEqual(
      UNKNOWN_TOTALS
    );
  });

  it("reads as unknown when the folded rows describe a DIFFERENT head than the cache claims", () => {
    const refreshedUnderneath = toBranchFileChangeTotals(
      [
        { additions: 10, deletions: 5 },
        { additions: 2, deletions: 3 },
      ],
      OLD_SHA
    );
    expect(currentFileTotals(refreshedUnderneath, HEAD_SHA, HEAD_SHA)).toEqual(
      UNKNOWN_TOTALS
    );
  });

  it("reads as unknown when the fold saw rows for more than one head", () => {
    const midRefresh = toBranchFileChangeTotals(
      [{ additions: 10, deletions: 5 }],
      null
    );
    expect(currentFileTotals(midRefresh, HEAD_SHA, HEAD_SHA)).toEqual(
      UNKNOWN_TOTALS
    );
  });

  it("reads as unknown when the cache was never synced (null cache head)", () => {
    expect(currentFileTotals(changes, null, HEAD_SHA)).toEqual(UNKNOWN_TOTALS);
  });

  it("reads as unknown when the branch has no head sha (never pushed)", () => {
    expect(currentFileTotals(changes, HEAD_SHA, null)).toEqual(UNKNOWN_TOTALS);
  });

  it("preserves a partial current cache (one dimension null) once head-matched", () => {
    expect(
      currentFileTotals(
        toBranchFileChangeTotals(
          [
            { additions: 10, deletions: 5 },
            { additions: null, deletions: 3 },
          ],
          HEAD_SHA
        ),
        HEAD_SHA,
        HEAD_SHA
      )
    ).toEqual({ additions: null, deletions: 8, filesChanged: 2 });
  });

  it("old-sha cache + current PR: display backfills from the PR diff stats", () => {
    const stale = currentFileTotals(changes, OLD_SHA, HEAD_SHA);
    expect(
      resolveDetailLoc(stale, { additions: 35, deletions: 7, changedFiles: 4 })
    ).toEqual({ additions: 35, deletions: 7, filesChanged: 4 });
  });

  it("old-sha cache: analytics median excludes the branch (unknown size)", () => {
    const stale = currentFileTotals(changes, OLD_SHA, HEAD_SHA);
    expect(analyticsPullRequestSize(BranchStatus.Merged, stale)).toBeNull();
  });

  it("no-PR case with a stale cache stays unknown (no fabricated LOC)", () => {
    const stale = currentFileTotals(changes, OLD_SHA, HEAD_SHA);
    expect(resolveDetailLoc(stale, null)).toEqual(UNKNOWN_TOTALS);
  });

  it("reads as unknown when the cache is CAPPED, even though it is fresh and head-matched", () => {
    expect(currentFileTotals(changes, HEAD_SHA, HEAD_SHA, true)).toEqual(
      UNKNOWN_TOTALS
    );
  });

  it("defaults to complete, so an un-migrated or unflagged caller keeps summing", () => {
    expect(currentFileTotals(changes, HEAD_SHA, HEAD_SHA)).toEqual({
      additions: 12,
      deletions: 8,
      filesChanged: 2,
    });
  });

  it("capped cache + current PR: display backfills from the PR diff stats", () => {
    const capped = currentFileTotals(changes, HEAD_SHA, HEAD_SHA, true);
    expect(
      resolveDetailLoc(capped, { additions: 35, deletions: 7, changedFiles: 4 })
    ).toEqual({ additions: 35, deletions: 7, filesChanged: 4 });
  });

  it("capped cache: analytics median excludes the branch (unknown size)", () => {
    const capped = currentFileTotals(changes, HEAD_SHA, HEAD_SHA, true);
    expect(analyticsPullRequestSize(BranchStatus.Merged, capped)).toBeNull();
  });

  it("no-PR case with a capped cache stays unknown (never a truncated sum)", () => {
    const capped = currentFileTotals(changes, HEAD_SHA, HEAD_SHA, true);
    expect(resolveDetailLoc(capped, null)).toEqual(UNKNOWN_TOTALS);
  });

  it("a capped cache that has ALSO gone stale is representable and reads unknown", () => {
    expect(currentFileTotals(changes, OLD_SHA, HEAD_SHA, true)).toEqual(
      UNKNOWN_TOTALS
    );
  });
});
