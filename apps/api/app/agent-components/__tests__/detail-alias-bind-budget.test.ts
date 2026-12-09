import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: {},
  withDb: vi.fn(),
}));

import {
  countPredicateBindParameters,
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
} from "@/lib/postgres-bind-parameters";
import { PRISMA_IMPLICIT_BIND_PARAMETERS } from "../../agent-sessions/service/write-chunking";
import { usageNameIdentityWhere } from "../detail-usage-reads";
import { loadUsageGroupsLinkedElsewhere } from "../org-population";
import {
  BIND_PARAMETERS_RESERVED_PER_STATEMENT,
  INVENTORY_USAGE_ID_CHUNK_SIZE,
} from "../usage-bind-budget";

const ORG = "org-iss-7284";
const KIND = "skill";

const ORG_SCOPE_BIND_COUNT = 1;

const COUNTED_PREDICATE_BIND_BUDGET =
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS -
  BIND_PARAMETERS_RESERVED_PER_STATEMENT +
  ORG_SCOPE_BIND_COUNT;

const OVER_CEILING_ALIAS_COUNT = POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS;

type GroupByArgs = { where: Record<string, unknown> };

function makeFakeDb() {
  const groupBy = vi.fn((_args: GroupByArgs) => Promise.resolve([]));
  return {
    db: {
      agentComponentSessionUsage: { groupBy },
      definitionVersion: { findMany: vi.fn() },
    } as unknown as Parameters<typeof loadUsageGroupsLinkedElsewhere>[0],
    groupBy,
  };
}

function inventoryIds(count: number): string[] {
  return Array.from(
    { length: count },
    (_unused, index) => `component-${index}`
  );
}

function aliases(count: number): string[] {
  return Array.from({ length: count }, (_unused, index) => `alias-${index}`);
}

function emittedStatementWidths(
  groupBy: ReturnType<typeof makeFakeDb>["groupBy"]
): number[] {
  return groupBy.mock.calls.map(([args]) =>
    countPredicateBindParameters(args.where)
  );
}

function askedAliases(args: GroupByArgs): string[] {
  const [nameWhere] = args.where.AND as {
    componentKeyNormalized: { in: string[] };
  }[];
  return nameWhere.componentKeyNormalized.in;
}

function askedIds(args: GroupByArgs): string[] {
  return (args.where.agentComponentId as { in: string[] }).in;
}

describe("loadUsageGroupsLinkedElsewhere alias bind budget (ISS-7284)", () => {
  it("asks for an alias set an unsplit predicate could not have emitted", () => {
    expect(
      countPredicateBindParameters(
        usageNameIdentityWhere(aliases(OVER_CEILING_ALIAS_COUNT))
      )
    ).toBeGreaterThanOrEqual(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
  });

  it("keeps every emitted statement inside the reserved bind budget", async () => {
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsLinkedElsewhere(
      db,
      ORG,
      KIND,
      aliases(OVER_CEILING_ALIAS_COUNT),
      inventoryIds(3)
    );

    const statementWidths = emittedStatementWidths(groupBy);
    expect(statementWidths.length).toBeGreaterThan(0);
    expect(Math.max(...statementWidths)).toBeLessThanOrEqual(
      COUNTED_PREDICATE_BIND_BUDGET
    );
  });

  it("partitions the alias set — every name asked for exactly once", async () => {
    const { db, groupBy } = makeFakeDb();
    const keys = aliases(OVER_CEILING_ALIAS_COUNT);

    await loadUsageGroupsLinkedElsewhere(db, ORG, KIND, keys, [
      "other-component",
    ]);

    const asked = groupBy.mock.calls.flatMap(([args]) => askedAliases(args));
    expect(asked).toHaveLength(keys.length);
    expect(new Set(asked)).toEqual(new Set(keys));
  });

  it("still covers every inventory id under each alias chunk", async () => {
    const { db, groupBy } = makeFakeDb();
    const otherInventoryIds = inventoryIds(3);

    await loadUsageGroupsLinkedElsewhere(
      db,
      ORG,
      KIND,
      aliases(OVER_CEILING_ALIAS_COUNT),
      otherInventoryIds
    );

    const byAliasChunk = new Map<string, string[]>();
    for (const [args] of groupBy.mock.calls) {
      const chunkKey = askedAliases(args)[0];
      const seen = byAliasChunk.get(chunkKey) ?? [];
      seen.push(...askedIds(args));
      byAliasChunk.set(chunkKey, seen);
    }
    expect(byAliasChunk.size).toBeGreaterThan(1);
    for (const seen of byAliasChunk.values()) {
      expect(seen).toEqual(otherInventoryIds);
    }
    expect(groupBy.mock.calls).toHaveLength(byAliasChunk.size);
  });

  it("leaves an alias set that fits the budget in a single un-split chunk", async () => {
    const { db, groupBy } = makeFakeDb();
    const keys = aliases(900);

    await loadUsageGroupsLinkedElsewhere(
      db,
      ORG,
      KIND,
      keys,
      inventoryIds(INVENTORY_USAGE_ID_CHUNK_SIZE)
    );

    const aliasSlices = new Set(
      groupBy.mock.calls.map(([args]) => askedAliases(args).length)
    );
    expect(aliasSlices).toEqual(new Set([keys.length]));
    expect(Math.max(...emittedStatementWidths(groupBy))).toBeLessThanOrEqual(
      COUNTED_PREDICATE_BIND_BUDGET
    );
  });

  it("keeps enough headroom for the binds Prisma adds that no caller can count", () => {
    expect(BIND_PARAMETERS_RESERVED_PER_STATEMENT).toBeGreaterThanOrEqual(
      PRISMA_IMPLICIT_BIND_PARAMETERS
    );
  });
});
