import { beforeEach, describe, expect, it, vi } from "vitest";

const REPEATABLE_READ = "RepeatableRead";
const EXPECTED_SNAPSHOT_TX_TIMEOUT_MS = 30_000;

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: vi.fn().mockResolvedValue([]) },
}));

import { orphanGroupByCalls } from "@/__tests__/support/agent-components/usage-lane-doubles";
import { buildOrgComponentPopulation } from "../org-population";
import {
  buildPopulationDb,
  makeInventoryRow,
  makeOrphanUsage,
  makeRollup,
  ORG_A,
  type PopulationFixtures,
  TARGET_1,
} from "./org-population-fixtures";

function installSnapshotDb(fixtures: PopulationFixtures) {
  const pooled = buildPopulationDb(fixtures);
  const tx = buildPopulationDb(fixtures);
  const capturedTxOptions: { isolationLevel?: string; timeout?: number }[] = [];

  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(pooled.db)
  );
  mocks.withDb.tx.mockImplementation(
    (
      callback: (client: unknown) => unknown,
      options?: { isolationLevel?: string; timeout?: number }
    ) => {
      capturedTxOptions.push(options ?? {});
      return callback(tx.db);
    }
  );

  return { pooled, tx, capturedTxOptions };
}

function splitLaneFixtures(): PopulationFixtures {
  return {
    inventory: [
      makeInventoryRow({
        id: "c-review",
        componentKind: "command",
        componentKey: "code-review",
        name: "Code Review",
        computeTargetId: TARGET_1,
      }),
    ],
    rollups: [
      makeRollup({
        agentComponentId: "c-review",
        sessionId: "s-fk-1",
        invocationCount: 5,
        errorCount: 2,
      }),
      makeRollup({
        agentComponentId: "c-review",
        sessionId: "s-fk-2",
        invocationCount: 3,
        errorCount: 0,
      }),
    ],
    orphanUsage: [
      makeOrphanUsage({
        agentSessionId: "s-orphan-1",
        componentKind: "command",
        componentKey: "code-review",
        invocationCount: 4,
        errorCount: 1,
      }),
    ],
  };
}

describe("buildOrgComponentPopulation — consistent usage snapshot (ISS-4669)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads FK-linked and orphan usage on the SAME transaction client, not the pooled connection", async () => {
    const { pooled, tx } = installSnapshotDb(splitLaneFixtures());

    await buildOrgComponentPopulation(pooled.db as never, {
      organizationId: ORG_A,
    });

    expect(tx.groupBy).toHaveBeenCalledTimes(2);
    expect(orphanGroupByCalls({ groupBy: tx.groupBy })).toHaveLength(1);
    expect(pooled.groupBy).not.toHaveBeenCalled();
    expect(pooled.usageFindMany).not.toHaveBeenCalled();
  });

  it("reads the org INVENTORY bound on that same transaction client (ISS-6180, davetho)", async () => {
    const { pooled, tx } = installSnapshotDb(splitLaneFixtures());

    await buildOrgComponentPopulation(pooled.db as never, {
      organizationId: ORG_A,
    });

    expect(tx.findMany).toHaveBeenCalled();
    expect(pooled.findMany).not.toHaveBeenCalled();
    expect(tx.inventoryGroupBy).not.toHaveBeenCalled();
    expect(pooled.inventoryGroupBy).not.toHaveBeenCalled();
  });

  it("opens the usage-read transaction at RepeatableRead isolation with a raised timeout", async () => {
    const { pooled, capturedTxOptions } = installSnapshotDb(
      splitLaneFixtures()
    );

    await buildOrgComponentPopulation(pooled.db as never, {
      organizationId: ORG_A,
    });

    expect(mocks.withDb.tx).toHaveBeenCalledTimes(1);
    expect(capturedTxOptions).toHaveLength(1);
    expect(capturedTxOptions[0]?.isolationLevel).toBe(REPEATABLE_READ);
    expect(capturedTxOptions[0]?.timeout).toBe(EXPECTED_SNAPSHOT_TX_TIMEOUT_MS);
    const { Prisma: actualPrisma } =
      await vi.importActual<typeof import("@repo/database")>("@repo/database");
    expect(actualPrisma.TransactionIsolationLevel.RepeatableRead).toBe(
      REPEATABLE_READ
    );
  });

  it("reconciles FK-linked + orphan usage for one identity: no lane dropped, no double-count", async () => {
    const { pooled } = installSnapshotDb(splitLaneFixtures());

    const merged = await buildOrgComponentPopulation(pooled.db as never, {
      organizationId: ORG_A,
    });

    const review = [...merged.values()].find((m) => m.key === "code-review");
    expect(review).toBeDefined();
    expect(review?.totalInvocations).toBe(12);
    expect(review?.totalErrors).toBe(3);
    expect(review?.sessionIds.size).toBe(3);
  });
});
