import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import { loadUsageGroupsForInventory } from "../org-population";
import { INVENTORY_USAGE_ID_CHUNK_SIZE } from "../usage-bind-budget";

const ORG = "org-usage-chunking";

describe("loadUsageGroupsForInventory id chunking (ISS-5516)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the chunk size under the Postgres bind-parameter ceiling", () => {
    expect(INVENTORY_USAGE_ID_CHUNK_SIZE).toBeLessThan(
      POSTGRES_MAX_BIND_PARAMETERS
    );
  });

  it("issues no query for an empty id list", async () => {
    const { db, groupBy } = makeFakeDb();

    const result = await loadUsageGroupsForInventory(db, ORG, []);

    expect(result).toEqual([]);
    expect(groupBy).not.toHaveBeenCalled();
  });

  it("issues exactly one statement for an id list within one chunk", async () => {
    const ids = idsOfLength(INVENTORY_USAGE_ID_CHUNK_SIZE);
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(db, ORG, ids);

    expect(groupBy).toHaveBeenCalledTimes(1);
  });

  it("keeps every IN predicate within the chunk size for an over-chunk id list", async () => {
    const ids = idsOfLength(INVENTORY_USAGE_ID_CHUNK_SIZE * 2 + 1);
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(db, ORG, ids);

    const args = groupByArgs(groupBy);
    expect(args).toHaveLength(3);
    for (const arg of args) {
      expect(arg.where.agentComponentId.in.length).toBeLessThanOrEqual(
        INVENTORY_USAGE_ID_CHUNK_SIZE
      );
      expect(arg.where.session.artifact.organizationId).toBe(ORG);
    }
  });

  it("partitions the id set — nothing skipped, nothing queried twice", async () => {
    const ids = idsOfLength(INVENTORY_USAGE_ID_CHUNK_SIZE * 2 + 1);
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(db, ORG, ids);

    const queried = groupByArgs(groupBy).flatMap(
      (arg) => arg.where.agentComponentId.in
    );
    expect(queried).toHaveLength(ids.length);
    expect(new Set(queried)).toEqual(new Set(ids));
  });

  it("concatenates every chunk's groups into the returned rollup", async () => {
    const ids = idsOfLength(INVENTORY_USAGE_ID_CHUNK_SIZE * 2 + 1);
    const { db } = makeFakeDb();

    const result = await loadUsageGroupsForInventory(db, ORG, ids);

    expect(result).toHaveLength(ids.length);
    expect(new Set(result.map((row) => row.agentComponentId))).toEqual(
      new Set(ids)
    );
  });

  it("stays bind-safe and complete for an id set far past the bind ceiling", async () => {
    const ids = idsOfLength(POSTGRES_MAX_BIND_PARAMETERS * 3);
    const { db, groupBy, peakConcurrent } = makeFakeDb();

    const result = await loadUsageGroupsForInventory(db, ORG, ids);

    const args = groupByArgs(groupBy);
    const widest = Math.max(
      ...args.map((arg) => arg.where.agentComponentId.in.length)
    );
    expect(widest).toBeLessThan(POSTGRES_MAX_BIND_PARAMETERS);
    expect(result).toHaveLength(ids.length);
    expect(peakConcurrent()).toBe(1);
  });

  it("propagates a rejecting chunk instead of returning partial usage", async () => {
    const ids = idsOfLength(INVENTORY_USAGE_ID_CHUNK_SIZE * 2);
    const { db } = makeFakeDb({ rejectOnCall: 2 });

    await expect(loadUsageGroupsForInventory(db, ORG, ids)).rejects.toThrow(
      CHUNK_FAILURE
    );
  });
});

const CHUNK_FAILURE = "chunk read failed";

function idsOfLength(length: number): string[] {
  return Array.from({ length }, (_unused, index) => `c${index}`);
}

function groupByArgs(groupBy: ReturnType<typeof makeFakeDb>["groupBy"]) {
  return groupBy.mock.calls.map(
    ([args]) =>
      args as {
        where: {
          agentComponentId: { in: string[] };
          session: { artifact: { organizationId: string } };
        };
      }
  );
}

function makeFakeDb(options: { rejectOnCall?: number } = {}) {
  let inFlight = 0;
  let peak = 0;
  let callIndex = 0;
  const groupBy = vi.fn(
    (args: { where: { agentComponentId: { in: string[] } } }) => {
      callIndex += 1;
      if (options.rejectOnCall === callIndex) {
        return Promise.reject(new Error(CHUNK_FAILURE));
      }
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      const rows = args.where.agentComponentId.in.map((id) => ({
        agentComponentId: id,
        agentSessionId: `s-${id}`,
        gitBranch: "",
        harness: "claude",
        componentKind: "tool",
        componentKey: `key-${id}`,
        componentVersionHash: null,
        definitionVersionId: null,
        _sum: { invocationCount: 1, errorCount: 0 },
        _max: { lastInvokedAt: null },
      }));
      return Promise.resolve().then(() => {
        inFlight -= 1;
        return rows;
      });
    }
  );
  return {
    db: {
      agentComponentSessionUsage: { groupBy },
      definitionVersion: { findMany: vi.fn().mockResolvedValue([]) },
    } as never,
    groupBy,
    peakConcurrent: () => peak,
  };
}
