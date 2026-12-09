import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BranchCandidateActivity } from "../branch-candidate-activity-sql";
import type { BranchListOperationQuery } from "../branch-list-query";
import { loadBranchAnalyticsRowCohorts } from "./analytics-row-cohorts";

const mocks = vi.hoisted(() => ({
  getBranchAnalyticsRows: vi.fn(),
  getBranchCandidateSnapshots: vi.fn(),
  readBranchAnalyticsCandidates: vi.fn(),
  getBranchRowsById: vi.fn(),
  getBranchServerAnalyticsRows: vi.fn(),
  branchAnalyticsQuerySpanAttributes: vi.fn().mockReturnValue({}),
  setAppSpanAttributes: vi.fn(),
}));

vi.mock("@repo/observability/tracing/spans", () => ({
  setAppSpanAttributes: mocks.setAppSpanAttributes,
  withAppSpan: (_name: string, callback: () => unknown) => callback(),
}));

vi.mock("../branch-candidate-read", () => ({
  getBranchCandidateSnapshots: mocks.getBranchCandidateSnapshots,
}));

vi.mock("../branch-list-sql/branch-analytics-candidates-read", () => ({
  readBranchAnalyticsCandidates: mocks.readBranchAnalyticsCandidates,
}));

vi.mock("../branch-server-analytics-cohort", () => ({
  getBranchServerAnalyticsRows: mocks.getBranchServerAnalyticsRows,
  branchAnalyticsQuerySpanAttributes: mocks.branchAnalyticsQuerySpanAttributes,
}));

vi.mock("./persisted-row-read", () => ({
  getBranchAnalyticsRows: mocks.getBranchAnalyticsRows,
  getBranchRowsById: mocks.getBranchRowsById,
}));

describe("loadBranchAnalyticsRowCohorts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBranchAnalyticsRows.mockImplementation(
      async (_db, _organizationId, branchIds: string[]) =>
        branchIds.map((id) => analyticsRow(id))
    );
    mocks.getBranchCandidateSnapshots.mockResolvedValue([]);
    mocks.readBranchAnalyticsCandidates.mockResolvedValue([]);
    mocks.branchAnalyticsQuerySpanAttributes.mockReturnValue({});
    mocks.getBranchRowsById.mockImplementation(
      async (_db, _organizationId, branchIds: string[]) =>
        branchIds.map((id) => analyticsRow(id))
    );
  });

  it("hydrates persisted dated analytics rows from the requested window's cohort", async () => {
    const canonicalCandidates = [
      candidate("branch-a", new Date("2026-07-31T00:00:00.000Z")),
      candidate("branch-b", new Date("2026-08-02T00:00:00.000Z")),
    ];
    mocks.getBranchCandidateSnapshots.mockResolvedValueOnce(
      canonicalCandidates
    );

    const result = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      query({ startDate: new Date("2026-08-01T00:00:00.000Z") }),
      "2026-08-20T12:00:00.000Z"
    );

    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledOnce();
    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      expect.objectContaining({
        startDate: new Date("2026-08-01T00:00:00.000Z"),
        endDate: undefined,
        evaluationNow: new Date("2026-08-20T12:00:00.000Z"),
      }),
      BranchCandidateActivity.Stored
    );
    expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledOnce();
    expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      ["branch-b"],
      [canonicalCandidates[1]]
    );
    expect(result.rows.map((row) => row.id)).toEqual(["branch-b"]);
    expect(result.canonicalRows.map((row) => row.id)).toEqual(["branch-b"]);
  });

  it("retains null and future activity when filtering date-windowed analytics rows", async () => {
    const canonicalCandidates = [
      candidate("old-activity", new Date("2026-07-31T00:00:00.000Z")),
      candidate("in-window-activity", new Date("2026-08-05T00:00:00.000Z")),
      candidate("unavailable-activity"),
      candidate("future-activity", new Date("2026-08-21T00:00:00.000Z")),
      candidate("after-window-activity", new Date("2026-08-15T00:00:00.000Z")),
      candidate("end-boundary-activity", new Date("2026-08-10T00:00:00.000Z")),
    ];
    mocks.getBranchCandidateSnapshots.mockResolvedValueOnce(
      canonicalCandidates
    );

    const result = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      query({
        startDate: new Date("2026-08-01T00:00:00.000Z"),
        endDate: new Date("2026-08-10T00:00:00.000Z"),
      }),
      "2026-08-20T12:00:00.000Z"
    );

    expect(result.rows.map((row) => row.id)).toEqual([
      "in-window-activity",
      "unavailable-activity",
      "future-activity",
      "end-boundary-activity",
    ]);
    expect(result.canonicalRows.map((row) => row.id)).toEqual([
      "in-window-activity",
      "unavailable-activity",
      "future-activity",
      "end-boundary-activity",
    ]);
  });

  it("evaluates the caller-supplied evaluationNow rather than recomputing it from nowIso", async () => {
    const canonicalCandidates = [
      candidate(
        "future-relative-to-evaluation-now",
        new Date("2026-08-16T00:00:00.000Z")
      ),
    ];
    mocks.getBranchCandidateSnapshots.mockResolvedValueOnce(
      canonicalCandidates
    );

    const result = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      query({
        startDate: new Date("2026-08-01T00:00:00.000Z"),
        endDate: new Date("2026-08-10T00:00:00.000Z"),
        evaluationNow: new Date("2026-08-15T00:00:00.000Z"),
      }),
      "2026-08-20T12:00:00.000Z"
    );

    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      expect.objectContaining({
        evaluationNow: new Date("2026-08-15T00:00:00.000Z"),
      }),
      BranchCandidateActivity.Stored
    );
    expect(result.rows.map((row) => row.id)).toEqual([
      "future-relative-to-evaluation-now",
    ]);
  });

  it("filters canonical server rows for direct date-only server analytics", async () => {
    const canonicalCandidates = [
      candidate("branch-a", new Date("2026-07-31T00:00:00.000Z")),
      candidate("branch-b", new Date("2026-08-02T00:00:00.000Z")),
    ];
    mocks.getBranchCandidateSnapshots.mockResolvedValueOnce(
      canonicalCandidates
    );
    mocks.getBranchAnalyticsRows.mockResolvedValueOnce([
      analyticsRow("branch-a"),
      analyticsRow("branch-b"),
    ]);

    const result = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      query({
        pageMode: BranchListPageMode.Server,
        startDate: new Date("2026-08-01T00:00:00.000Z"),
        endDate: new Date("2026-08-08T00:00:00.000Z"),
      }),
      "2026-08-20T12:00:00.000Z"
    );

    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledOnce();
    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      expect.objectContaining({
        startDate: new Date("2026-07-25T00:00:00.000Z"),
        endDate: new Date("2026-08-08T00:00:00.000Z"),
        evaluationNow: new Date("2026-08-20T12:00:00.000Z"),
      }),
      BranchCandidateActivity.Stored
    );
    expect(mocks.getBranchServerAnalyticsRows).not.toHaveBeenCalled();
    expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledOnce();
    expect(result.rows.map((row) => row.id)).toEqual(["branch-b"]);
    expect(result.canonicalRows.map((row) => row.id)).toEqual([
      "branch-a",
      "branch-b",
    ]);
  });

  it("does not project server analytics rows only to honor a non-default sort", async () => {
    const canonicalCandidates = [
      candidate("branch-a", new Date("2026-07-31T00:00:00.000Z")),
      candidate("branch-b", new Date("2026-08-02T00:00:00.000Z")),
    ];
    mocks.getBranchCandidateSnapshots.mockResolvedValueOnce(
      canonicalCandidates
    );
    mocks.getBranchAnalyticsRows.mockResolvedValueOnce([
      analyticsRow("branch-a"),
      analyticsRow("branch-b"),
    ]);

    const result = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      query({
        pageMode: BranchListPageMode.Server,
        sortKey: BranchListSortKey.Name,
        sortDir: BranchListSortDirection.Asc,
        startDate: new Date("2026-08-01T00:00:00.000Z"),
        endDate: new Date("2026-08-08T00:00:00.000Z"),
      }),
      "2026-08-20T12:00:00.000Z"
    );

    expect(mocks.getBranchServerAnalyticsRows).not.toHaveBeenCalled();
    expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledOnce();
    expect(result.rows.map((row) => row.id)).toEqual(["branch-b"]);
    expect(result.canonicalRows.map((row) => row.id)).toEqual([
      "branch-a",
      "branch-b",
    ]);
  });

  it("keeps windowed and canonical populations distinct with one compact SQL cohort", async () => {
    seedProjectedServerScope();
    const result = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      {
        ...projectedServerQuery(),
        endDate: new Date("2026-08-08T00:00:00.000Z"),
      },
      "2026-08-20T12:00:00.000Z"
    );
    expect(mocks.readBranchAnalyticsCandidates).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "org-1",
      expect.objectContaining({
        startDate: new Date("2026-07-25T00:00:00.000Z"),
        endDate: new Date("2026-08-08T00:00:00.000Z"),
        names: ["branch-b"],
        evaluationNow: new Date("2026-08-20T12:00:00.000Z"),
      })
    );
    expect(mocks.getBranchCandidateSnapshots).not.toHaveBeenCalled();
    expect(mocks.getBranchRowsById).not.toHaveBeenCalled();
    expect(mocks.getBranchServerAnalyticsRows).not.toHaveBeenCalled();
    expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "org-1",
      ["branch-a", "branch-b"],
      [
        expect.objectContaining({ id: "branch-a" }),
        expect.objectContaining({ id: "branch-b" }),
      ]
    );
    expect(result.rows.map((row) => row.id)).toEqual(["branch-b"]);
    expect(result.canonicalRows.map((row) => row.id)).toEqual([
      "branch-a",
      "branch-b",
    ]);
  });

  it("filters both arms on the stored instant, linked-session fallback included", async () => {
    const candidates = [
      candidate("old-linked", new Date("2026-07-31T00:00:00.000Z")),
      candidate("current-linked", new Date("2026-08-03T00:00:00.000Z")),
      candidate("unknown"),
    ];
    mocks.readBranchAnalyticsCandidates.mockResolvedValue(candidates);
    const filtered = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      projectedServerQuery(),
      "2026-08-20T12:00:00.000Z"
    );
    expect(filtered.rows.map((row) => row.id)).toEqual([
      "current-linked",
      "unknown",
    ]);
    expect(filtered.canonicalRows.map((row) => row.id)).toEqual([
      "current-linked",
      "unknown",
    ]);
    mocks.getBranchCandidateSnapshots.mockResolvedValue(candidates);
    const unfiltered = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      { ...projectedServerQuery(), names: undefined },
      "2026-08-20T12:00:00.000Z"
    );
    expect(unfiltered.rows.map((row) => row.id)).toEqual([
      "current-linked",
      "unknown",
    ]);
  });

  it("reuses the initial row set for unbounded analytics", async () => {
    const candidates = [candidate("branch-a"), candidate("branch-b")];
    mocks.getBranchCandidateSnapshots.mockResolvedValueOnce(candidates);

    const result = await loadBranchAnalyticsRowCohorts(
      db(),
      "org-1",
      query(),
      "2026-08-20T12:00:00.000Z"
    );

    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledOnce();
    expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledOnce();
    expect(result.canonicalRows).toBe(result.rows);
  });
});

function projectedServerQuery(): BranchListOperationQuery {
  return query({
    pageMode: BranchListPageMode.Server,
    startDate: new Date("2026-08-01T00:00:00.000Z"),
    names: ["branch-b"],
  });
}

function seedProjectedServerScope() {
  mocks.readBranchAnalyticsCandidates.mockResolvedValue([
    candidate("branch-a", new Date("2026-07-31T00:00:00.000Z")),
    candidate("branch-b", new Date("2026-08-02T00:00:00.000Z")),
  ]);
}

function db(): Parameters<typeof loadBranchAnalyticsRowCohorts>[0] {
  return {} as Parameters<typeof loadBranchAnalyticsRowCohorts>[0];
}

function query(
  overrides: Partial<BranchListOperationQuery> = {}
): BranchListOperationQuery {
  return {
    limit: 20,
    offset: 0,
    ...overrides,
  };
}

function candidate(id: string, lastActivityAt: Date | null = null) {
  return {
    id,
    repositorySortKey: "closedloop-ai/closedloop-ai",
    branchSortKey: id,
    lastActivityAt,
    activityAtom: null,
    linkedSessionActivityAt: null,
  };
}

function analyticsRow(id: string) {
  return {
    id,
    status: BranchStatus.Open,
    projectId: null,
    pullRequestDetails: [],
    branch: {
      repositoryId: null,
      repositoryFullName: "closedloop-ai/closedloop-ai",
      repository: null,
      firstPushedAt: null,
      pushSource: null,
      activityAtoms: [],
      headSha: null,
      headShaSource: null,
      headShaObservedAt: null,
      branchName: id,
      fileCacheStatus: null,
      fileCacheHeadSha: null,
      fileCacheCapped: null,
      fileCacheFileCount: null,
      fileChanges: [],
    },
  };
}
