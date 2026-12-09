import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { log } from "@repo/observability/log";
import { setAppSpanAttributes } from "@repo/observability/tracing/spans";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
});

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@repo/observability/tracing/spans", () => ({
  setAppSpanAttributes: vi.fn(),
  withAppSpan: (_name: string, callback: () => unknown) => callback(),
}));

import {
  branchId,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidateIds,
  mockBranchCandidatePage,
  normalizeRenderedSql,
  now,
  organizationId,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import {
  getMockWithDb,
  mockWithDbCall,
  mockWithDbTx,
} from "@/__tests__/utils/db-helpers";
import {
  BranchListEnrichmentFailureKind,
  BranchListEnrichmentRead,
  branchListEnrichmentFailureThrottle,
} from "./branch-list-enrichment";
import { branchReadService } from "./branch-read-service";

describe("Branches list enrichment fails open (ISS-10297)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  const TIMEOUT_ERROR = "canceling statement due to statement timeout";
  const FAILED_OPEN_EVENT = "[branches-list] enrichment read failed open";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    branchListEnrichmentFailureThrottle.clear();
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow({})]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function listServerPage() {
    return branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
    });
  }

  function listLegacyPage() {
    return branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
    });
  }

  function failedOpenLogLines() {
    return vi
      .mocked(log.error)
      .mock.calls.filter(([message]) => message === FAILED_OPEN_EVENT);
  }

  it("returns the rows with analytics omitted when the usage/identity read fails", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockRejectedValue(new Error(TIMEOUT_ERROR));

    const response = await listServerPage();

    expect(response.items.map((item) => item.id)).toEqual([branchId]);
    expect(response.sessionCostUsd).toBeUndefined();
    expect(response.lifetimeSessionCostUsd).toBeUndefined();
    expect(response.items[0]?.sessionIds).toEqual([]);
  });

  it("logs and traces the usage/identity failure instead of swallowing it", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockRejectedValue(new Error(TIMEOUT_ERROR));

    await listServerPage();

    expect(log.error).toHaveBeenCalledWith(
      FAILED_OPEN_EVENT,
      expect.objectContaining({
        organizationId,
        read: BranchListEnrichmentRead.Identity,
        failureKind: BranchListEnrichmentFailureKind.ReadError,
        rowCount: 1,
      })
    );
    expect(setAppSpanAttributes).toHaveBeenCalledWith(
      expect.objectContaining({
        "branches.list.enrichment.failed_open": true,
        "branches.list.enrichment.failed_open.read":
          BranchListEnrichmentRead.Identity,
      })
    );
  });

  it("keeps a database timeout distinguishable from a programming defect", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockRejectedValue(
      new TypeError("cannot read properties of undefined")
    );

    await listServerPage();

    expect(log.error).toHaveBeenCalledWith(
      FAILED_OPEN_EVENT,
      expect.objectContaining({
        failureKind: BranchListEnrichmentFailureKind.ProgrammingError,
        errorName: "TypeError",
      })
    );
  });

  it("retries on a fresh snapshot when the enrichment failure aborted the transaction", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockRejectedValue(new Error(TIMEOUT_ERROR));

    let transactionCount = 0;
    getMockWithDb().tx = vi
      .fn()
      .mockImplementation(async (callback: (tx: unknown) => unknown) => {
        transactionCount += 1;
        const result = await callback(mockDb);
        if (transactionCount === 1) {
          throw new Error(
            "Transaction already closed: A query cannot be executed on an expired transaction"
          );
        }
        return result;
      });

    const response = await listServerPage();

    expect(transactionCount).toBe(2);
    expect(response.items.map((item) => item.id)).toEqual([branchId]);
  });

  it("does not retry when a CORE row read is what failed", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockRejectedValue(
      new Error("core branch row read failed")
    );

    let transactionCount = 0;
    getMockWithDb().tx = vi
      .fn()
      .mockImplementation(async (callback: (tx: unknown) => unknown) => {
        transactionCount += 1;
        return await callback(mockDb);
      });

    await expect(listServerPage()).rejects.toThrow(
      "core branch row read failed"
    );
    expect(transactionCount).toBe(1);
  });

  it("does not retry the corpus scan when its snapshot expires", async () => {
    const expired = Object.assign(new Error("Transaction already closed"), {
      code: "P2028",
    });
    mockDb.$queryRaw.mockRejectedValue(expired);

    await expect(listServerPage()).rejects.toBe(expired);

    expect(getMockWithDb().tx).toHaveBeenCalledTimes(1);
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1);
    expect(failedOpenLogLines()).toHaveLength(0);
  });

  it("bounds the failure log to one line per org, read and kind in a window", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockRejectedValue(new Error(TIMEOUT_ERROR));

    await listServerPage();
    await listServerPage();

    expect(failedOpenLogLines()).toHaveLength(1);
  });

  it("returns the rows with analytics omitted when the LEGACY path's enrichment fails", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockRejectedValue(new Error(TIMEOUT_ERROR));

    const response = await listLegacyPage();

    expect(response.items.map((item) => item.id)).toEqual([branchId]);
    expect(response.sessionCostUsd).toBeUndefined();
    expect(response.lifetimeSessionCostUsd).toBeUndefined();
    expect(response.sessionBranchCount).toBeUndefined();
    expect(response.items[0]?.attributedCostUsd).toBeUndefined();
    expect(response.items[0]?.sessionIds).toEqual([]);
    expect(log.error).toHaveBeenCalledWith(
      FAILED_OPEN_EVENT,
      expect.objectContaining({
        organizationId,
        read: BranchListEnrichmentRead.Identity,
        failureKind: BranchListEnrichmentFailureKind.ReadError,
      })
    );
  });

  it("still computes the LEGACY path's divisor when both reads succeed", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-1", "4.00"),
    ]);

    const response = await listLegacyPage();

    expect(response.items.map((item) => item.id)).toEqual([branchId]);
    expect(response.sessionBranchCount).toEqual({ "s-1": 1 });
    expect(response.items[0]?.attributedCostUsd).toEqual(expect.any(Number));
    expect(failedOpenLogLines()).toHaveLength(0);
  });

  it("returns the page without attributed cost when only the divisor read fails", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifactLink.findMany.mockImplementation(
      (args: { where?: { targetId?: unknown } }) =>
        args?.where?.targetId
          ? Promise.resolve([makeSessionLink(branchId, "s-1", "4.00")])
          : Promise.reject(new Error(TIMEOUT_ERROR))
    );

    const response = await listServerPage();

    expect(response.items.map((item) => item.id)).toEqual([branchId]);
    expect(response.items[0]?.attributedCostUsd).toBeUndefined();
    expect(response.sessionBranchCount).toBeUndefined();
    expect(response.sessionCostUsd).toEqual({ "s-1": 4 });
    expect(log.error).toHaveBeenCalledWith(
      FAILED_OPEN_EVENT,
      expect.objectContaining({
        organizationId,
        read: BranchListEnrichmentRead.SessionBranchDivisor,
        failureKind: BranchListEnrichmentFailureKind.ReadError,
      })
    );
  });

  // ISS-15123: past the former cap these reads run for the largest orgs on the
  // REQUIRED detail path, so they share the list's failure domain.
  it.each([
    {
      read: BranchListEnrichmentRead.GlobalDivisorCandidates,
      failRead: (db: ReturnType<typeof createMockDb>) => {
        const answer = db.$queryRaw.getMockImplementation();
        db.$queryRaw.mockImplementation((query: unknown) =>
          isDivisorCandidateSql(query)
            ? Promise.reject(new Error(TIMEOUT_ERROR))
            : answer?.(query)
        );
      },
    },
    {
      read: BranchListEnrichmentRead.SessionBranchDivisor,
      failRead: (db: ReturnType<typeof createMockDb>) => {
        db.artifactLink.findMany.mockImplementation(
          (args: { where?: { targetId?: unknown } }) =>
            args?.where?.targetId
              ? Promise.resolve([makeSessionLink(branchId, "s-1", "4.00")])
              : Promise.reject(new Error(TIMEOUT_ERROR))
        );
      },
    },
  ])(
    "answers the Branch detail with a null attributed cost when the $read read fails",
    async ({ read, failRead }) => {
      mockBranchCandidatePage(mockDb, [branchId]);
      mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow({}));
      mockDb.artifactLink.findMany.mockResolvedValue([
        makeSessionLink(branchId, "s-1", "4.00"),
      ]);
      failRead(mockDb);

      const detail = await branchReadService.getBranchDetail(
        organizationId,
        branchId
      );

      expect(detail?.estimatedCostUsd).toBe(4);
      expect(detail?.attributedCostUsd).toBeNull();
      expect(log.error).toHaveBeenCalledWith(
        FAILED_OPEN_EVENT,
        expect.objectContaining({
          organizationId,
          read,
          failureKind: BranchListEnrichmentFailureKind.ReadError,
        })
      );
    }
  );
});

function isDivisorCandidateSql(query: unknown): boolean {
  const sql = normalizeRenderedSql(query);
  return (
    sql.startsWith("SELECT a.id FROM artifacts a INNER JOIN branch_detail b") &&
    !sql.includes("WHERE a.id =")
  );
}
