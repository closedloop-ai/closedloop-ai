import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
});

import {
  branchId,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidateIds,
  now,
  organizationId,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import {
  getMockWithDb,
  mockWithDbCall,
  mockWithDbTx,
} from "@/__tests__/utils/db-helpers";
import { branchListEnrichmentFailureThrottle } from "./branch-list-enrichment";
import { branchReadService } from "./branch-read-service";

describe("branchReadService analytics cohort scan (ISS-8016)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    branchListEnrichmentFailureThrottle.clear();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    getMockWithDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow({})]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-1", "4.00"),
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("scans the candidate set once for a date-windowed analytics request", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);

    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 50,
      offset: 0,
      startDate: new Date("2026-07-02T00:00:00.000Z"),
      endDate: new Date("2026-07-03T23:59:59.000Z"),
    });

    expect(candidateScanSql(mockDb)).toHaveLength(1);
  });

  it("scans the candidate set once for an un-windowed analytics request", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);

    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(candidateScanSql(mockDb)).toHaveLength(1);
  });

  it("scans the candidate set once for a server page with no date window", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);

    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
    });

    expect(candidateScanSql(mockDb)).toHaveLength(1);
  });

  it("does not retry filtered server analytics when the candidate SQL fails", async () => {
    const failure = new Error("candidate read failed");
    const priorRead = mockDb.$queryRaw.getMockImplementation();
    const candidateSql: string[] = [];
    mockDb.$queryRaw.mockImplementation((statement) => {
      const sql = renderSql(statement);
      if (sql.includes("WITH dims AS") && sql.includes(CANDIDATE_SCAN)) {
        candidateSql.push(sql);
        return Promise.reject(failure);
      }
      return priorRead?.(statement) ?? Promise.resolve([]);
    });

    await expect(
      branchReadService.getBranchAnalytics(organizationId, {
        limit: 25,
        offset: 0,
        pageMode: BranchListPageMode.Server,
        names: ["branch-1"],
      })
    ).rejects.toBe(failure);
    expect(candidateSql).toHaveLength(1);
    expect(candidateSql[0]).not.toContain("branch_collaborator_identity");
  });

  it("does not retry filtered server analytics when the snapshot itself expires", async () => {
    const expired = Object.assign(new Error("snapshot expired"), {
      code: "P2028",
    });
    const priorRead = mockDb.$queryRaw.getMockImplementation();
    const candidateSql: string[] = [];
    mockDb.$queryRaw.mockImplementation((statement) => {
      const sql = renderSql(statement);
      if (sql.includes("WITH dims AS") && sql.includes(CANDIDATE_SCAN)) {
        candidateSql.push(sql);
        return Promise.reject(expired);
      }
      return priorRead?.(statement) ?? Promise.resolve([]);
    });

    await expect(
      branchReadService.getBranchAnalytics(organizationId, {
        limit: 25,
        offset: 0,
        pageMode: BranchListPageMode.Server,
        names: ["branch-1"],
      })
    ).rejects.toBe(expired);
    expect(candidateSql).toHaveLength(1);
  });

  it("reads both cohorts from the denominator predicate with no partition column", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);

    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 50,
      offset: 0,
      startDate: new Date("2026-07-02T00:00:00.000Z"),
    });

    const [sql] = candidateScanSql(mockDb);
    expect(sql).not.toContain('AS "productEligible"');
    expect(occurrences(sql ?? "", "b.verified_publication")).toBe(1);
  });
});

function candidateScanSql(mockDb: ReturnType<typeof createMockDb>): string[] {
  return mockDb.$queryRaw.mock.calls
    .map((call) => renderSql(call[0]))
    .filter((sql) => sql.includes(CANDIDATE_SCAN));
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const CANDIDATE_SCAN = 'b.last_activity_at AS "lastActivityAt"';
