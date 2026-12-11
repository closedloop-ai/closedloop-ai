import {
  BRANCH_LOC_MAX_PARAM,
  BRANCH_LOC_MIN_PARAM,
} from "@repo/api/src/types/branch";
import {
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BranchCandidateActivity } from "./branch-candidate-activity-sql";
import type { BranchCandidateSnapshot } from "./branch-candidate-read";
import type { BranchListOperationQuery } from "./branch-list-query";
import { loadBranchAnalyticsRowCohorts } from "./branch-read-service/analytics-row-cohorts";
import { getBranchServerAnalyticsRows } from "./branch-server-analytics-cohort";

const mocks = vi.hoisted(() => ({
  getBranchCandidateSnapshots: vi.fn(),
  readBranchAnalyticsCandidates: vi.fn(),
  getBranchRowsById: vi.fn(),
  getBranchAnalyticsRows: vi.fn(),
  projectBranchListRows: vi.fn(),
}));

vi.mock("@repo/observability/tracing/spans", () => ({
  setAppSpanAttributes: vi.fn(),
  withAppSpan: (_name: string, callback: () => unknown) => callback(),
}));
vi.mock("./branch-candidate-read", () => ({
  getBranchCandidateSnapshots: mocks.getBranchCandidateSnapshots,
}));
vi.mock("./branch-list-sql/branch-analytics-candidates-read", () => ({
  readBranchAnalyticsCandidates: mocks.readBranchAnalyticsCandidates,
}));
vi.mock("./branch-list-projection", () => ({
  projectBranchListRows: mocks.projectBranchListRows,
}));
vi.mock("./branch-read-service/persisted-row-read", () => ({
  getBranchAnalyticsRows: mocks.getBranchAnalyticsRows,
  getBranchRowsById: mocks.getBranchRowsById,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getBranchCandidateSnapshots.mockResolvedValue([
    candidate("branch-1"),
    candidate("branch-2"),
  ]);
  mocks.readBranchAnalyticsCandidates.mockResolvedValue([
    candidate("branch-2"),
  ]);
  mocks.getBranchAnalyticsRows.mockImplementation(
    (_db: unknown, _org: string, ids: readonly string[]) =>
      Promise.resolve(ids.map((id) => ({ id })))
  );
});

describe("ISS-13627 compact server analytics cohort", () => {
  it("hydrates only analytics evidence from the full default candidate cohort", async () => {
    const result = await getBranchServerAnalyticsRows(
      db(),
      "org-1",
      query(),
      NOW
    );
    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledOnce();
    expect(mocks.readBranchAnalyticsCandidates).not.toHaveBeenCalled();
    expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "org-1",
      ["branch-1", "branch-2"],
      [candidate("branch-1"), candidate("branch-2")]
    );
    expect(result.map((row) => row.id)).toEqual(["branch-1", "branch-2"]);
    expect(mocks.getBranchRowsById).not.toHaveBeenCalled();
    expect(mocks.projectBranchListRows).not.toHaveBeenCalled();
  });

  it.each([
    { [BRANCH_LOC_MIN_PARAM]: 10, [BRANCH_LOC_MAX_PARAM]: 200 },
    { names: ["branch-2"] },
  ])(
    "uses the SQL cohort for row-derived filters (%j), not the display projection",
    async (filters) => {
      const result = await getBranchServerAnalyticsRows(
        db(),
        "org-1",
        query(filters),
        NOW
      );
      expect(
        mocks.readBranchAnalyticsCandidates
      ).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "org-1",
        expect.objectContaining(filters)
      );
      expect(mocks.getBranchCandidateSnapshots).not.toHaveBeenCalled();
      expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "org-1",
        ["branch-2"],
        [candidate("branch-2")]
      );
      expect(result.map((row) => row.id)).toEqual(["branch-2"]);
      expect(mocks.getBranchRowsById).not.toHaveBeenCalled();
      expect(mocks.projectBranchListRows).not.toHaveBeenCalled();
    }
  );

  it("pins the operation clock without overriding an explicit evaluation instant", async () => {
    await getBranchServerAnalyticsRows(db(), "org-1", query(), NOW);
    expect(mocks.getBranchCandidateSnapshots).toHaveBeenLastCalledWith(
      expect.anything(),
      "org-1",
      expect.objectContaining({ evaluationNow: new Date(NOW) }),
      BranchCandidateActivity.Stored
    );
    const evaluationNow = new Date("2026-08-19T00:00:00.000Z");
    await getBranchServerAnalyticsRows(
      db(),
      "org-1",
      query({ evaluationNow }),
      NOW
    );
    expect(mocks.getBranchCandidateSnapshots).toHaveBeenLastCalledWith(
      expect.anything(),
      "org-1",
      expect.objectContaining({ evaluationNow }),
      BranchCandidateActivity.Stored
    );
  });

  it("does not make order-insensitive analytics pay a row projection for sorting", async () => {
    await getBranchServerAnalyticsRows(
      db(),
      "org-1",
      query({
        sortKey: BranchListSortKey.Name,
        sortDir: BranchListSortDirection.Asc,
      }),
      NOW
    );
    expect(mocks.getBranchCandidateSnapshots).toHaveBeenCalledOnce();
    expect(mocks.readBranchAnalyticsCandidates).not.toHaveBeenCalled();
    expect(mocks.getBranchRowsById).not.toHaveBeenCalled();
    expect(mocks.projectBranchListRows).not.toHaveBeenCalled();
  });

  it.each([2, 60])(
    "keeps all %i matching branches despite limit and offset, with one compact canonical read",
    async (count) => {
      const candidates = Array.from({ length: count }, (_, index) =>
        candidate(`branch-${index}`)
      );
      mocks.readBranchAnalyticsCandidates.mockResolvedValue(candidates);
      mocks.projectBranchListRows.mockRejectedValue(
        new Error("Optional display identity unavailable")
      );
      const result = await loadBranchAnalyticsRowCohorts(
        db(),
        "org-1",
        query({
          names: candidates.map((row) => row.id),
          limit: 25,
          offset: 100,
          startDate: new Date("2026-08-01T00:00:00.000Z"),
        }),
        NOW
      );
      expect(
        mocks.readBranchAnalyticsCandidates
      ).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "org-1",
        expect.objectContaining({
          startDate: new Date("2026-08-01T00:00:00.000Z"),
          endDate: undefined,
        })
      );
      expect(mocks.getBranchAnalyticsRows).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "org-1",
        candidates.map((row) => row.id),
        candidates
      );
      expect(result.rows.map((row) => row.id)).toEqual(
        candidates.map((row) => row.id)
      );
      expect(result.canonicalRows).toHaveLength(count);
      expect(mocks.getBranchRowsById).not.toHaveBeenCalled();
      expect(mocks.projectBranchListRows).not.toHaveBeenCalled();
    }
  );
});

const NOW = "2026-08-20T12:00:00.000Z";
function db(): Parameters<typeof getBranchServerAnalyticsRows>[0] {
  return {} as Parameters<typeof getBranchServerAnalyticsRows>[0];
}
function query(
  overrides: Partial<BranchListOperationQuery> = {}
): BranchListOperationQuery {
  return {
    limit: 25,
    offset: 0,
    pageMode: BranchListPageMode.Server,
    ...overrides,
  };
}
function candidate(id: string): BranchCandidateSnapshot {
  return {
    id,
    repositorySortKey: "closedloop-ai/closedloop-ai",
    branchSortKey: id,
    lastActivityAt: null,
    activityAtom: null,
    linkedSessionActivityAt: null,
  };
}
