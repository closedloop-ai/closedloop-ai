import {
  BranchViewCheckKind,
  BranchViewChecksProviderState,
} from "@repo/api/src/types/branch-check-projection";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { StatusCheckRollupFailureReason } from "@repo/api/src/types/github";
import { describe, expect, it } from "vitest";
import { BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT } from "../branch-stored-checks-select";
import {
  type BranchStoredChecksProjectionInput,
  projectSelectedPullRequestChecks,
} from "./selected-pull-request-checks-projection";

const PR_HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);
const MEASURED_AT = new Date("2026-08-20T00:00:00.000Z");

describe("projectSelectedPullRequestChecks (ISS-8241 Half A)", () => {
  it("serves the rows measured at this PR's head, and a rollup counted from them", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({ checksDetailHeadSha: PR_HEAD }),
      PR_HEAD
    );

    expect(projected.checksStatus).toBe(ChecksStatus.Failing);
    expect(projected.checksTotal).toBe(2);
    expect(projected.checks?.providerState).toBe(
      BranchViewChecksProviderState.Available
    );
    expect(projected.checks?.items.map((item) => item.name)).toEqual(["ci"]);
  });

  it("withholds the branch's rollup once it belongs to another revision", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({ checksDetailHeadSha: OTHER_HEAD }),
      PR_HEAD
    );

    expect(projected).toEqual({
      checksStatus: null,
      checksPassed: null,
      checksTotal: null,
    });
  });

  it("withholds it when no producer has measured any head", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({ checksDetailHeadSha: null, checksDetailUpdatedAt: null }),
      PR_HEAD
    );

    expect(projected.checks).toBeUndefined();
    expect(projected.checksStatus).toBeNull();
  });

  it("withholds it when the pull request itself has no recorded head", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({ checksDetailHeadSha: PR_HEAD }),
      null
    );

    expect(projected.checks).toBeUndefined();
    expect(projected.checksStatus).toBeNull();
  });

  it("matches a head recorded in a different case rather than reading it as another revision", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({ checksDetailHeadSha: PR_HEAD.toUpperCase() }),
      PR_HEAD
    );

    expect(projected.checksStatus).toBe(ChecksStatus.Failing);
  });

  it("keeps a FAILED provider read from carrying a rollup no producer wrote for this head", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailHeadSha: PR_HEAD,
        checksDetailProviderState:
          BranchViewChecksProviderState.ProviderUnavailable,
        checksDetailUnavailableReason:
          StatusCheckRollupFailureReason.RateLimited,
      }),
      PR_HEAD
    );

    expect(projected.checksStatus).toBeNull();
    expect(projected.checksPassed).toBeNull();
    expect(projected.checksTotal).toBeNull();
    expect(projected.checks?.providerState).toBe(
      BranchViewChecksProviderState.ProviderUnavailable
    );
    expect(projected.checks?.unavailableReason).toBe(
      StatusCheckRollupFailureReason.RateLimited
    );
    expect(projected.checks?.totalCount).toBe(0);
    expect(projected.checks?.truncated).toBe(false);
  });

  it("reports a measured EMPTY population as its own state, not as an unmeasured head", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailHeadSha: PR_HEAD,
        checksDetailProviderState: BranchViewChecksProviderState.NoChecks,
        checksDetailTotalCount: 0,
        statusChecks: [],
      }),
      PR_HEAD
    );

    expect(projected.checks?.providerState).toBe(
      BranchViewChecksProviderState.NoChecks
    );
    expect(projected.checksTotal).toBe(0);
    expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
    expect(projected.checksPassed).toBeNull();
  });

  it("does not count a stale-head row toward the cap or report a truncation it did not cause", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailHeadSha: PR_HEAD,
        statusChecks: [
          ...Array.from(
            { length: BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT },
            (_, index) => statusCheckRow(index)
          ),
          statusCheckRow(999, OTHER_HEAD),
        ],
      }),
      PR_HEAD
    );

    expect(projected.checks?.truncated).toBe(false);
    expect(projected.checks?.items).toHaveLength(
      BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT
    );
  });

  it("reports an over-limit row set as truncated instead of quietly shortening it", () => {
    const rows = Array.from(
      { length: BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT + 1 },
      (_, index) => statusCheckRow(index)
    );

    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailHeadSha: PR_HEAD,
        checksDetailTotalCount: rows.length,
        statusChecks: rows,
      }),
      PR_HEAD
    );

    expect(projected.checks?.truncated).toBe(true);
    expect(projected.checks?.items).toHaveLength(
      BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT
    );
  });

  it("reports a stale-head-crowded window as truncated rather than as a short complete list", () => {
    const crowded = [
      ...Array.from({ length: 160 }, (_, index) =>
        statusCheckRow(index, OTHER_HEAD)
      ),
      ...Array.from({ length: 41 }, (_, index) => statusCheckRow(index)),
    ];

    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailHeadSha: PR_HEAD,
        checksDetailTotalCount: 120,
        statusChecks: crowded,
      }),
      PR_HEAD
    );

    expect(projected.checks?.items).toHaveLength(41);
    expect(projected.checks?.totalCount).toBe(120);
    expect(projected.checks?.truncated).toBe(true);
  });

  it("does not call an unsaturated window truncated just because the producer stored fewer rows than it counted", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailHeadSha: PR_HEAD,
        checksDetailTotalCount: 12,
        statusChecks: [statusCheckRow(0), statusCheckRow(1)],
      }),
      PR_HEAD
    );

    expect(projected.checks?.items).toHaveLength(2);
    expect(projected.checks?.truncated).toBe(false);
  });

  it("never counts a row measured at another head toward this PR's checks", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailHeadSha: PR_HEAD,
        statusChecks: [statusCheckRow(0), statusCheckRow(1, OTHER_HEAD)],
      }),
      PR_HEAD
    );

    expect(projected.checks?.items.map((item) => item.id)).toEqual(["check-0"]);
  });

  it("states a passed count over the population it serves", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailTotalCount: 1,
        statusChecks: [passingRow(0)],
      }),
      PR_HEAD
    );

    expect(projected.checksPassed).toBe(1);
    expect(projected.checksStatus).toBe(ChecksStatus.Passing);
    expect(projected.checks?.items).toHaveLength(1);
  });

  it("carries the producer's own truncation through even when nothing overflowed here", () => {
    const projected = projectSelectedPullRequestChecks(
      storedChecks({
        checksDetailTruncated: true,
        checksDetailTotalCount: 1,
        statusChecks: [statusCheckRow(0)],
      }),
      PR_HEAD
    );

    expect(projected.checks?.truncated).toBe(true);
  });

  describe("the rollup is counted from the rows, never read from checks_status", () => {
    it("calls a complete, all-passing population passing", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [passingRow(0), passingRow(1)],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Passing);
    });

    it("lets one failure outrank every passing row beside it", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [passingRow(0), statusCheckRow(1)],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Failing);
    });

    it("calls a population with an unfinished run pending, not passing", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            passingRow(0),
            { ...passingRow(1), status: "IN_PROGRESS", conclusion: null },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Pending);
    });

    it("refuses to call a TRUNCATED all-passing population passing", () => {
      const rows = Array.from(
        { length: BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT + 1 },
        (_, index) => passingRow(index)
      );

      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: rows.length,
          statusChecks: rows,
        }),
        PR_HEAD
      );

      expect(projected.checks?.truncated).toBe(true);
      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
    });

    it("refuses to call a PRODUCER-truncated population passing even with every counted row in hand", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTruncated: true,
          checksDetailTotalCount: 1,
          statusChecks: [passingRow(0)],
        }),
        PR_HEAD
      );

      expect(projected.checks?.items).toHaveLength(1);
      expect(projected.checks?.totalCount).toBe(1);
      expect(projected.checks?.truncated).toBe(true);
      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
    });

    it("refuses to call a population passing when it stores fewer rows than it counted", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 9,
          statusChecks: [passingRow(0)],
        }),
        PR_HEAD
      );

      expect(projected.checks?.truncated).toBe(false);
      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
    });

    it("refuses to bucket an outcome word it does not recognize", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            passingRow(0),
            { ...passingRow(1), conclusion: "QUARANTINED" },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
    });

    it("does not call a population of purely inconclusive rows passing", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 1,
          statusChecks: [{ ...passingRow(0), conclusion: "SKIPPED" }],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
    });

    it("does not let an inconclusive row spoil an otherwise complete pass", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            passingRow(0),
            { ...passingRow(1), conclusion: "SKIPPED" },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Passing);
    });
  });

  describe("the passed count is counted from the same classified rows", () => {
    it("counts a row that ran and reached no verdict of its own", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            passingRow(0),
            { ...passingRow(1), conclusion: "SKIPPED" },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Passing);
      expect(projected.checksPassed).toBe(2);
      expect(projected.checksTotal).toBe(2);
    });

    it("does not count a failing row", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [passingRow(0), statusCheckRow(1)],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Failing);
      expect(projected.checksPassed).toBe(1);
    });

    it("does not count a run that has not finished", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            passingRow(0),
            { ...passingRow(1), status: "IN_PROGRESS", conclusion: null },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Pending);
      expect(projected.checksPassed).toBe(1);
    });

    it("does not count an outcome word it cannot read", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            passingRow(0),
            { ...passingRow(1), conclusion: "QUARANTINED" },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
      expect(projected.checksPassed).toBe(1);
    });

    it("withholds the count when the cap dropped rows it never saw", () => {
      const rows = Array.from(
        { length: BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT + 1 },
        (_, index) => passingRow(index)
      );

      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: rows.length,
          statusChecks: rows,
        }),
        PR_HEAD
      );

      expect(projected.checks?.truncated).toBe(true);
      expect(projected.checksPassed).toBeNull();
    });

    it("withholds the count on a PRODUCER-truncated population with every counted row in hand", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTruncated: true,
          checksDetailTotalCount: 1,
          statusChecks: [passingRow(0)],
        }),
        PR_HEAD
      );

      expect(projected.checks?.items).toHaveLength(1);
      expect(projected.checks?.totalCount).toBe(1);
      expect(projected.checksPassed).toBeNull();
    });

    it("withholds the count when it stores fewer rows than it counted", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 9,
          statusChecks: [passingRow(0)],
        }),
        PR_HEAD
      );

      expect(projected.checks?.truncated).toBe(false);
      expect(projected.checksPassed).toBeNull();
    });

    it("withholds the count over rows that all SKIPPED", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            { ...passingRow(0), conclusion: "SKIPPED" },
            { ...passingRow(1), conclusion: "SKIPPED" },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
      expect(projected.checksTotal).toBe(2);
      expect(projected.checksPassed).toBeNull();
    });

    it("withholds the count over rows that all CANCELLED", () => {
      const projected = projectSelectedPullRequestChecks(
        storedChecks({
          checksDetailTotalCount: 2,
          statusChecks: [
            { ...passingRow(0), conclusion: "CANCELLED" },
            { ...passingRow(1), conclusion: "CANCELLED" },
          ],
        }),
        PR_HEAD
      );

      expect(projected.checksStatus).toBe(ChecksStatus.Unknown);
      expect(projected.checksTotal).toBe(2);
      expect(projected.checksPassed).toBeNull();
    });
  });
});

function passingRow(index: number, headSha = PR_HEAD) {
  return {
    ...statusCheckRow(index, headSha),
    status: "COMPLETED",
    conclusion: "SUCCESS",
  };
}

function statusCheckRow(index: number, headSha = PR_HEAD) {
  return {
    providerKey: `check-${index}`,
    headSha,
    kind: BranchViewCheckKind.CheckRun,
    name: `ci-${index}`,
    status: "completed",
    conclusion: "failure",
    targetUrl: null,
    position: index,
  };
}

function storedChecks(
  overrides: Partial<BranchStoredChecksProjectionInput> = {}
): BranchStoredChecksProjectionInput {
  return {
    checksDetailHeadSha: PR_HEAD,
    checksDetailTotalCount: 2,
    checksDetailTruncated: false,
    checksDetailProviderState: BranchViewChecksProviderState.Available,
    checksDetailUnavailableReason: null,
    checksDetailUpdatedAt: MEASURED_AT,
    statusChecks: [
      {
        providerKey: "check-0",
        headSha: PR_HEAD,
        kind: BranchViewCheckKind.CheckRun,
        name: "ci",
        status: "completed",
        conclusion: "failure",
        targetUrl: null,
        position: 0,
      },
    ],
    ...overrides,
  };
}
