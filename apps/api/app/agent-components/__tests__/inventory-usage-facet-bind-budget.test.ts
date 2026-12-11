import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: {},
  withDb: vi.fn(),
}));

import {
  countPredicateBindParameters,
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
} from "@/lib/postgres-bind-parameters";
import { loadUsageGroupsForInventory } from "../org-population";
import { usageSearchWhere } from "../org-population-reads";
import { INVENTORY_USAGE_ID_CHUNK_SIZE } from "../usage-bind-budget";

const ORG = "org-1";
const SEARCH = "review";
const KINDS = ["skill", "command", "subagent"] as const;

const NAME_MATCHED_IDENTITY_COUNT = 5000;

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

function inventoryIds(count: number): string[] {
  return Array.from(
    { length: count },
    (_unused, index) => `component-${index}`
  );
}

const NAME_MATCHED_IDENTITIES = Array.from(
  { length: NAME_MATCHED_IDENTITY_COUNT },
  (_unused, index) => ({ kind: "skill", key: `name-matched-key-${index}` })
);

const SEARCH_FACET = {
  search: SEARCH,
  nameMatchedIdentities: NAME_MATCHED_IDENTITIES,
};

const ADVERSARIAL_ID_COUNT = INVENTORY_USAGE_ID_CHUNK_SIZE * 2;

function facetBindWidth(): number {
  return countPredicateBindParameters({
    ...usageSearchWhere(SEARCH_FACET),
    componentKind: { in: [...KINDS] },
    session: { artifact: { organizationId: ORG } },
  });
}

describe("loadUsageGroupsForInventory facet bind budget (ISS-7271)", () => {
  it("emits arms the fixed reserve could never have held — the premise of the defect", () => {
    expect(countPredicateBindParameters(usageSearchWhere(SEARCH_FACET))).toBe(
      2 * NAME_MATCHED_IDENTITY_COUNT + 2
    );
    expect(facetBindWidth()).toBeGreaterThan(INVENTORY_USAGE_ID_CHUNK_SIZE / 4);
  });

  it("keeps a full chunk plus the request's own facet width inside the bind ceiling", async () => {
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(
      db,
      ORG,
      inventoryIds(ADVERSARIAL_ID_COUNT),
      {},
      null,
      KINDS,
      SEARCH_FACET
    );

    const widths = emittedChunkWidths(groupBy);
    expect(widths.length).toBeGreaterThan(0);
    const widest = Math.max(...widths);
    expect(widest).toBeLessThan(INVENTORY_USAGE_ID_CHUNK_SIZE);
    expect(widest + facetBindWidth()).toBeLessThanOrEqual(
      POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS
    );
  });

  it("still covers the whole id set once the facet narrows the chunk", async () => {
    const { db, groupBy } = makeFakeDb();
    const ids = inventoryIds(ADVERSARIAL_ID_COUNT + 1);

    await loadUsageGroupsForInventory(
      db,
      ORG,
      ids,
      {},
      null,
      KINDS,
      SEARCH_FACET
    );

    const seen = groupBy.mock.calls.flatMap(
      ([args]) => args.where.agentComponentId.in
    );
    expect(seen).toEqual(ids);
  });
});
