import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  organizationId as branchFixtureOrganizationId,
  branchId,
  createMockDb,
  makeBranchRow,
  mockBranchCandidateIds,
  mockBranchCandidatePage,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import {
  getMockWithDb,
  mockWithDbAll,
  mockWithDbTx,
} from "@/__tests__/utils/db-helpers";
import {
  BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS,
  BRANCH_PRODUCT_READ_SNAPSHOT_FULL_CORPUS_TIMEOUT_MS,
  BRANCH_PRODUCT_READ_SNAPSHOT_MAX_WAIT_MS,
  BranchProductReadWorkload,
  withBranchProductReadSnapshot,
} from "./branch-product-read-snapshot";
import { branchReadService } from "./branch-read-service";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

const organizationId = "11111111-1111-4111-8111-111111111111";
const executeRaw = vi.fn().mockResolvedValue(1);

const snapshotOptions = (timeout: number) => ({
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  maxWait: BRANCH_PRODUCT_READ_SNAPSHOT_MAX_WAIT_MS,
  timeout,
});

const expectedTimeoutByWorkload = {
  [BranchProductReadWorkload.Bounded]:
    BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS,
  [BranchProductReadWorkload.FullCorpus]:
    BRANCH_PRODUCT_READ_SNAPSHOT_FULL_CORPUS_TIMEOUT_MS,
} satisfies Record<BranchProductReadWorkload, number>;

describe("withBranchProductReadSnapshot", () => {
  it("pins the bounded budget at 45s, the full-corpus budget at 90s, and the wait at 2s", () => {
    expect(BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS).toBe(45_000);
    expect(BRANCH_PRODUCT_READ_SNAPSHOT_FULL_CORPUS_TIMEOUT_MS).toBe(90_000);
    expect(BRANCH_PRODUCT_READ_SNAPSHOT_MAX_WAIT_MS).toBe(2000);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDbTx({ $executeRaw: executeRaw });
  });

  it.each([
    BranchProductReadWorkload.Bounded,
    BranchProductReadWorkload.FullCorpus,
  ])(
    "bounds %s repeatable reads with that workload's own execution budget",
    async (workload) => {
      await expect(
        withBranchProductReadSnapshot(
          organizationId,
          async () => "read",
          workload
        )
      ).resolves.toBe("read");

      expect(getMockWithDb().tx).toHaveBeenCalledWith(
        expect.any(Function),
        snapshotOptions(expectedTimeoutByWorkload[workload])
      );
      expect(executeRaw).not.toHaveBeenCalled();
    }
  );

  it("gives the full corpus a strictly larger execution budget than a bounded read", () => {
    expect(BRANCH_PRODUCT_READ_SNAPSHOT_FULL_CORPUS_TIMEOUT_MS).toBeGreaterThan(
      BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS
    );
  });

  it("treats an unspecified workload as bounded", async () => {
    await expect(
      withBranchProductReadSnapshot(organizationId, async () => "read")
    ).resolves.toBe("read");

    expect(getMockWithDb().tx).toHaveBeenCalledWith(
      expect.any(Function),
      snapshotOptions(BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS)
    );
  });
});

describe("branchReadService snapshot wiring", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
    mockWithDbAll(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
  });

  it("opens each corpus response on its own workload's snapshot budget", async () => {
    mockDb.$queryRaw.mockResolvedValue([]);
    mockDb.artifact.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
    });
    await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
    });
    await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });
    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 50,
      offset: 0,
    });

    const expectedWorkloadsInCallOrder = [
      BranchProductReadWorkload.Bounded,
      BranchProductReadWorkload.FullCorpus,
      BranchProductReadWorkload.FullCorpus,
      BranchProductReadWorkload.FullCorpus,
      BranchProductReadWorkload.FullCorpus,
    ];
    const calls = getMockWithDb().tx.mock.calls;

    expect(calls).toHaveLength(expectedWorkloadsInCallOrder.length);
    expect(calls.map(([, options]) => options)).toEqual(
      expectedWorkloadsInCallOrder.map((workload) =>
        snapshotOptions(expectedTimeoutByWorkload[workload])
      )
    );
  });

  it("opens the server-mode list — the incident path — on the full-corpus budget", async () => {
    mockDb.$queryRaw.mockResolvedValue([]);
    mockDb.artifact.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
    });

    expect(getMockWithDb().tx).toHaveBeenCalledWith(
      expect.any(Function),
      snapshotOptions(BRANCH_PRODUCT_READ_SNAPSHOT_FULL_CORPUS_TIMEOUT_MS)
    );
  });

  it.each([
    {
      corpus: "list",
      read: () => branchReadService.listBranches(organizationId, LIST_QUERY),
      pooledStatements: 0,
    },
    {
      corpus: "usage",
      read: () => branchReadService.getBranchUsage(organizationId, LIST_QUERY),
      pooledStatements: 0,
    },
    {
      corpus: "analytics",
      read: () =>
        branchReadService.getBranchAnalytics(organizationId, LIST_QUERY),
      pooledStatements: 2,
    },
  ])(
    "reads the $corpus corpus on its repeatable-read snapshot, not the pooled client",
    async ({ read, pooledStatements }) => {
      const snapshotDb = createMockDb();
      snapshotDb.$queryRaw.mockResolvedValue([]);
      snapshotDb.artifact.findMany.mockResolvedValue([]);
      mockWithDbTx(snapshotDb);
      mockDb.$queryRaw.mockResolvedValue([]);

      await read();

      const isolationLevels = getMockWithDb().tx.mock.calls.map(
        ([, options]) => options.isolationLevel
      );
      expect(isolationLevels.length).toBeGreaterThan(0);
      expect(new Set(isolationLevels)).toEqual(
        new Set([Prisma.TransactionIsolationLevel.RepeatableRead])
      );
      expect(snapshotDb.$queryRaw).toHaveBeenCalled();
      expect(mockDb.$queryRaw).toHaveBeenCalledTimes(pooledStatements);
    }
  );

  it("fails a detail read closed when the Product gate finds the admitted branch ineligible", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockBranchCandidatePage(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, []);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());

    await expect(
      branchReadService.getBranchDetail(branchFixtureOrganizationId, branchId)
    ).resolves.toBeNull();
    expect(mockDb.artifactLink.findMany).toHaveBeenCalled();
  });

  it("reads detail identity on one bounded snapshot, not the plain client", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    const snapshotDb = createMockDb();
    mockWithDbTx(snapshotDb);

    await branchReadService.getBranchDetail(
      branchFixtureOrganizationId,
      branchId
    );

    expect(getMockWithDb().tx.mock.calls.map(([, options]) => options)).toEqual(
      [snapshotOptions(BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS)]
    );
    expect(snapshotDb.artifactLink.findMany).toHaveBeenCalled();
    expect(snapshotDb.gitHubCommentProjection.findMany).toHaveBeenCalled();
    expect(mockDb.artifactLink.findMany).not.toHaveBeenCalled();
    expect(mockDb.gitHubCommentProjection.findMany).not.toHaveBeenCalled();
  });

  it("uses candidate ids directly for the full usage corpus", async () => {
    const branchIds = Array.from(
      { length: 501 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
    );
    mockBranchCandidateIds(mockDb, branchIds);

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(mockDb.artifact.findMany).not.toHaveBeenCalled();
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          targetId: { in: branchIds },
        }),
      })
    );
    expect(response.totalBranches).toBe(501);
  });
});

const LIST_QUERY = { limit: 50, offset: 0 };
