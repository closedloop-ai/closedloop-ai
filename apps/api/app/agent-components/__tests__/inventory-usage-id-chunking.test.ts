import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: {},
  withDb: vi.fn(),
}));

import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import { loadUsageGroupsForInventory } from "../org-population";
import {
  BIND_PARAMETERS_RESERVED_PER_STATEMENT,
  INVENTORY_USAGE_ID_CHUNK_SIZE,
} from "../usage-bind-budget";

const ORG = "org-1";

type GroupByArgs = {
  where: { agentComponentId: { in: string[] } };
};

function makeFakeDb() {
  const groupBy = vi.fn((_args: GroupByArgs) => Promise.resolve([]));
  return {
    db: {
      agentComponentSessionUsage: { groupBy },
      definitionVersion: { findMany: vi.fn() },
    } as unknown as Parameters<typeof loadUsageGroupsForInventory>[0],
    groupBy,
  };
}

function emittedChunkWidths(
  groupBy: ReturnType<typeof makeFakeDb>["groupBy"]
): number[] {
  return groupBy.mock.calls.map(
    ([args]) => args.where.agentComponentId.in.length
  );
}

const ADVERSARIAL_ID_COUNT = INVENTORY_USAGE_ID_CHUNK_SIZE * 2;

function inventoryIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `component-${index}`);
}

describe("loadUsageGroupsForInventory id chunking (ISS-8239)", () => {
  it("keeps a FULL chunk plus the per-statement reserve within the accepted bind ceiling", async () => {
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(
      db,
      ORG,
      inventoryIds(ADVERSARIAL_ID_COUNT)
    );

    const widths = emittedChunkWidths(groupBy);
    expect(widths.length).toBeGreaterThan(0);
    const widest = Math.max(...widths);
    expect(widest).toBe(INVENTORY_USAGE_ID_CHUNK_SIZE);
    expect(widest + BIND_PARAMETERS_RESERVED_PER_STATEMENT).toBeLessThanOrEqual(
      POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS
    );
  });

  it("covers the whole id set across chunks without dropping a tail", async () => {
    const { db, groupBy } = makeFakeDb();
    const ids = inventoryIds(ADVERSARIAL_ID_COUNT + 1);

    await loadUsageGroupsForInventory(db, ORG, ids);

    const seen = groupBy.mock.calls.flatMap(
      ([args]) => args.where.agentComponentId.in
    );
    expect(seen).toEqual(ids);
  });

  it("issues no query for an empty id list", async () => {
    const { db, groupBy } = makeFakeDb();

    const result = await loadUsageGroupsForInventory(db, ORG, []);

    expect(result).toEqual([]);
    expect(groupBy).not.toHaveBeenCalled();
  });
});
