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
import { loadOrphanUsageRows, usageSearchWhere } from "../org-population-reads";
import { BIND_PARAMETERS_RESERVED_PER_STATEMENT } from "../usage-bind-budget";

const ORG = "org-iss-8932";
const SEARCH = "review";
const KINDS = ["skill", "command", "subagent"] as const;

const ORG_SCOPE_BIND_COUNT = 1;

const COUNTED_PREDICATE_BIND_BUDGET =
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS -
  BIND_PARAMETERS_RESERVED_PER_STATEMENT +
  ORG_SCOPE_BIND_COUNT;

const OVER_CEILING_IDENTITY_COUNT = 20_000;

const OVERLAPPING_KEY = "team-review-bot";

function nonOverlappingKey(index: number): string {
  return `name-matched-key-${index}`;
}

const NAME_MATCHED_IDENTITIES = [
  { kind: "skill", key: OVERLAPPING_KEY },
  ...Array.from(
    { length: OVER_CEILING_IDENTITY_COUNT - 1 },
    (_unused, index) => ({ kind: "skill", key: nonOverlappingKey(index) })
  ),
];

const SEARCH_FACET = {
  search: SEARCH,
  nameMatchedIdentities: NAME_MATCHED_IDENTITIES,
};

type WhereArgs = { where: Record<string, unknown> };

function makeFakeDb() {
  const groupBy = vi.fn((_args: WhereArgs) => Promise.resolve([]));
  return {
    db: {
      agentComponentSessionUsage: { groupBy },
      definitionVersion: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof loadUsageGroupsForInventory>[0],
    groupBy,
  };
}

function inventoryIds(count: number): string[] {
  return Array.from(
    { length: count },
    (_unused, index) => `component-${index}`
  );
}

function emittedWidths(groupBy: ReturnType<typeof makeFakeDb>["groupBy"]) {
  return groupBy.mock.calls.map(([args]) =>
    countPredicateBindParameters(args.where)
  );
}

type IdentityArm = { componentKind: string; componentKeyNormalized: string };
type ContainsFilter = { contains: string; mode: string };

function passMatches(
  where: Record<string, unknown>,
  row: { componentKind: string; componentKey: string }
): boolean {
  const normalized = row.componentKey.trim().toLowerCase();
  const containsFilter = where.componentKey as ContainsFilter | undefined;
  const negated = where.NOT as { componentKey: ContainsFilter } | undefined;
  const or = where.OR as
    | ({ componentKey?: ContainsFilter } & Partial<IdentityArm>)[]
    | undefined;
  if (containsFilter && !(negated || or)) {
    return normalized.includes(containsFilter.contains.toLowerCase());
  }
  if (!or) {
    throw new Error(`double does not model pass ${JSON.stringify(where)}`);
  }
  if (
    negated &&
    normalized.includes(negated.componentKey.contains.toLowerCase())
  ) {
    return false;
  }
  return or.some((arm) => {
    if (arm.componentKey) {
      return normalized.includes(arm.componentKey.contains.toLowerCase());
    }
    return (
      arm.componentKind === row.componentKind &&
      arm.componentKeyNormalized === normalized
    );
  });
}

function askedIdentityArms(
  groupBy: ReturnType<typeof makeFakeDb>["groupBy"]
): IdentityArm[] {
  return groupBy.mock.calls.flatMap(([args]) => {
    const or = (args.where.OR ?? []) as Partial<IdentityArm>[];
    return or.filter(
      (arm): arm is IdentityArm => arm.componentKeyNormalized !== undefined
    );
  });
}

const PARTITION_PROBE_ROWS = [
  { componentKind: "skill", componentKey: OVERLAPPING_KEY },
  { componentKind: "skill", componentKey: "unrelated-review-helper" },
  { componentKind: "skill", componentKey: nonOverlappingKey(0) },
  {
    componentKind: "skill",
    componentKey: nonOverlappingKey(OVER_CEILING_IDENTITY_COUNT - 2),
  },
  { componentKind: "command", componentKey: nonOverlappingKey(0) },
  { componentKind: "skill", componentKey: "no-match-anywhere" },
];

describe("?search= readmission bind budget (ISS-8932)", () => {
  it("asks for a facet an unsplit predicate could not have emitted", () => {
    expect(
      countPredicateBindParameters(usageSearchWhere(SEARCH_FACET))
    ).toBeGreaterThan(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
  });

  it("keeps every FK-lane statement inside the reserved bind budget", async () => {
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(
      db,
      ORG,
      inventoryIds(3),
      {},
      null,
      KINDS,
      SEARCH_FACET
    );

    const widths = emittedWidths(groupBy);
    expect(widths.length).toBeGreaterThan(1);
    expect(Math.max(...widths)).toBeLessThanOrEqual(
      COUNTED_PREDICATE_BIND_BUDGET
    );
  });

  it("partitions the FK lane's rows — each probe row matches exactly one pass", async () => {
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(
      db,
      ORG,
      inventoryIds(1),
      {},
      null,
      KINDS,
      SEARCH_FACET
    );

    for (const row of PARTITION_PROBE_ROWS) {
      const matched = groupBy.mock.calls.filter(([args]) =>
        passMatches(args.where, row)
      ).length;
      const expected = passMatches(
        usageSearchWhere(SEARCH_FACET) as Record<string, unknown>,
        row
      )
        ? 1
        : 0;
      expect({ key: row.componentKey, matched }).toEqual({
        key: row.componentKey,
        matched: expected,
      });
    }
  });

  it("asks for every readmitted identity exactly once", async () => {
    const { db, groupBy } = makeFakeDb();

    await loadUsageGroupsForInventory(
      db,
      ORG,
      inventoryIds(1),
      {},
      null,
      KINDS,
      SEARCH_FACET
    );

    const asked = askedIdentityArms(groupBy);
    expect(asked).toHaveLength(NAME_MATCHED_IDENTITIES.length);
    expect(new Set(asked.map((arm) => arm.componentKeyNormalized))).toEqual(
      new Set(NAME_MATCHED_IDENTITIES.map((identity) => identity.key))
    );
  });

  it("still covers every inventory id under each pass", async () => {
    const { db, groupBy } = makeFakeDb();
    const ids = inventoryIds(3);

    await loadUsageGroupsForInventory(
      db,
      ORG,
      ids,
      {},
      null,
      KINDS,
      SEARCH_FACET
    );

    for (const [args] of groupBy.mock.calls) {
      expect((args.where.agentComponentId as { in: string[] }).in).toEqual(ids);
    }
  });

  it("leaves a facet that fits in a single un-split statement", async () => {
    const { db, groupBy } = makeFakeDb();
    const facet = {
      search: SEARCH,
      nameMatchedIdentities: NAME_MATCHED_IDENTITIES.slice(0, 900),
    };

    await loadUsageGroupsForInventory(
      db,
      ORG,
      inventoryIds(3),
      {},
      null,
      KINDS,
      facet
    );

    expect(groupBy.mock.calls).toHaveLength(1);
    const [[args]] = groupBy.mock.calls;
    expect(args.where.OR).toEqual(
      (usageSearchWhere(facet) as { OR: unknown }).OR
    );
    expect(args.where.NOT).toBeUndefined();
  });

  it("bounds and partitions the ORPHAN lane, which has no id chunking to hide behind", async () => {
    const { db, groupBy } = makeFakeDb();

    await loadOrphanUsageRows(
      db,
      ORG,
      {
        kinds: KINDS,
        search: SEARCH,
        nameMatchedIdentities: [...NAME_MATCHED_IDENTITIES],
      },
      {}
    );

    const widths = emittedWidths(groupBy);
    expect(widths.length).toBeGreaterThan(1);
    expect(Math.max(...widths)).toBeLessThanOrEqual(
      COUNTED_PREDICATE_BIND_BUDGET
    );
    for (const row of PARTITION_PROBE_ROWS) {
      const matched = groupBy.mock.calls.filter(([args]) =>
        passMatches(args.where, row)
      ).length;
      expect({ key: row.componentKey, matched }).toEqual({
        key: row.componentKey,
        matched: passMatches(
          usageSearchWhere(SEARCH_FACET) as Record<string, unknown>,
          row
        )
          ? 1
          : 0,
      });
    }
  });
});
