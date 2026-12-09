import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: {},
  withDb: vi.fn(),
}));

import {
  countPredicateBindParameters,
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
} from "@/lib/postgres-bind-parameters";
import {
  loadChildUsageByPackId,
  loadDetailChildUsageRows,
  MAX_ORG_ORPHAN_USAGE_ROWS,
} from "../plugin-child-usage";
import { INVENTORY_USAGE_ID_CHUNK_SIZE } from "../usage-bind-budget";

const ORG = "org-iss-8932";
const PACK = "pack-under-test";

const OVER_CEILING_CHILD_COUNT = 20_000;

const OVER_CEILING_PACK_COUNT = 40_000;

const SHARED_KEY = "reviewer";
const CHILD_KIND = "command";
const FK_CHILD_ID = "child-0";

type ChildInvRow = {
  id: string;
  componentKind: string;
  componentKey: string;
  packId: string;
};

type UsageRow = {
  id: string;
  agentSessionId: string;
  agentComponentId: string | null;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
  errorCount: number;
  lastInvokedAt: Date | null;
};

type FkArm = { agentComponentId: { in: string[] } };
type IdentityArm = { componentKind: string; componentKeyNormalized: string };
type PrefilterArm = FkArm | IdentityArm;

function isFkArm(arm: PrefilterArm): arm is FkArm {
  return "agentComponentId" in arm;
}

function childRow(key: string, index: number): ChildInvRow {
  return {
    id: `child-${index}`,
    componentKind: CHILD_KIND,
    componentKey: key,
    packId: PACK,
  };
}

function childInventory(fillerCount: number): ChildInvRow[] {
  return [
    childRow(SHARED_KEY, 0),
    ...Array.from({ length: fillerCount }, (_unused, index) =>
      childRow(`filler-child-${index}`, index + 1)
    ),
  ];
}

const CHILD_USAGE: UsageRow[] = [
  {
    id: "usage-1",
    agentSessionId: "session-1",
    agentComponentId: FK_CHILD_ID,
    componentKind: CHILD_KIND,
    componentKey: "  ReViEwEr  ",
    invocationCount: 7,
    errorCount: 2,
    lastInvokedAt: new Date("2026-01-02T00:00:00.000Z"),
  },
  {
    id: "usage-2",
    agentSessionId: "session-2",
    agentComponentId: null,
    componentKind: CHILD_KIND,
    componentKey: SHARED_KEY,
    invocationCount: 5,
    errorCount: 1,
    lastInvokedAt: new Date("2026-01-01T00:00:00.000Z"),
  },
];

function foldKey(componentKey: string): string {
  return componentKey.trim().toLowerCase();
}

function armAdmits(arm: PrefilterArm, row: UsageRow): boolean {
  if (isFkArm(arm)) {
    return (
      row.agentComponentId !== null &&
      arm.agentComponentId.in.includes(row.agentComponentId)
    );
  }
  return (
    arm.componentKind === row.componentKind &&
    arm.componentKeyNormalized === foldKey(row.componentKey)
  );
}

function makeFakeDb(inventory: ChildInvRow[]) {
  const inventoryFindMany = vi.fn(
    (args: { where: { packId: { in: string[] } } }) => {
      const requested = new Set(args.where.packId.in);
      return Promise.resolve(
        inventory.filter((row) => requested.has(row.packId))
      );
    }
  );
  const usageFindMany = vi.fn((args: { where: { OR: PrefilterArm[] } }) =>
    Promise.resolve(
      CHILD_USAGE.filter((row) =>
        args.where.OR.some((arm) => armAdmits(arm, row))
      )
    )
  );
  return {
    db: {
      agentComponent: { findMany: inventoryFindMany },
      agentComponentSessionUsage: { findMany: usageFindMany },
    } as unknown as Parameters<typeof loadChildUsageByPackId>[0],
    inventoryFindMany,
    usageFindMany,
  };
}

function unsplitPrefilterWidth(childCount: number): number {
  return countPredicateBindParameters(
    Array.from({ length: childCount }, (_unused, index) => ({
      componentKind: CHILD_KIND,
      componentKeyNormalized: `key-${index}`,
    }))
  );
}

function packIds(count: number): string[] {
  return Array.from({ length: count }, (_unused, index) => `pack-${index}`);
}

describe("plugin child-usage prefilter bind budget (ISS-8932)", () => {
  it("asks for predicates an unsplit statement could not have emitted", () => {
    expect(unsplitPrefilterWidth(OVER_CEILING_CHILD_COUNT)).toBeGreaterThan(
      POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS
    );
    expect(
      countPredicateBindParameters(packIds(OVER_CEILING_PACK_COUNT))
    ).toBeGreaterThan(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
  });

  it("keeps every emitted usage statement inside the reserved bind budget", async () => {
    const { db, usageFindMany } = makeFakeDb(
      childInventory(OVER_CEILING_CHILD_COUNT)
    );

    await loadChildUsageByPackId(db, [PACK], ORG);

    const widths = usageFindMany.mock.calls.map(([args]) =>
      countPredicateBindParameters(args.where)
    );
    expect(widths.length).toBeGreaterThan(1);
    expect(Math.max(...widths)).toBeLessThanOrEqual(
      INVENTORY_USAGE_ID_CHUNK_SIZE
    );
  });

  it("keeps every emitted INVENTORY statement inside the reserved bind budget", async () => {
    const { db, inventoryFindMany } = makeFakeDb(childInventory(0));

    await loadChildUsageByPackId(db, packIds(OVER_CEILING_PACK_COUNT), ORG);

    const widths = inventoryFindMany.mock.calls.map(([args]) =>
      countPredicateBindParameters(args.where)
    );
    expect(widths.length).toBeGreaterThan(1);
    expect(Math.max(...widths)).toBeLessThanOrEqual(
      INVENTORY_USAGE_ID_CHUNK_SIZE
    );
  });

  it("asks for every requested pack exactly once across the inventory slices", async () => {
    const requested = packIds(OVER_CEILING_PACK_COUNT);
    const { db, inventoryFindMany } = makeFakeDb(childInventory(0));

    await loadChildUsageByPackId(db, requested, ORG);

    const asked = inventoryFindMany.mock.calls.flatMap(
      ([args]) => args.where.packId.in
    );
    expect(asked).toHaveLength(requested.length);
    expect(new Set(asked)).toEqual(new Set(requested));
  });

  it("asks for every child identity exactly once across the slices", async () => {
    const { db, usageFindMany } = makeFakeDb(
      childInventory(OVER_CEILING_CHILD_COUNT)
    );

    await loadChildUsageByPackId(db, [PACK], ORG);

    const asked = usageFindMany.mock.calls
      .flatMap(([args]) => args.where.OR)
      .filter((arm): arm is IdentityArm => !isFkArm(arm));
    expect(asked).toHaveLength(OVER_CEILING_CHILD_COUNT + 1);
    expect(new Set(asked.map((arm) => arm.componentKeyNormalized)).size).toBe(
      OVER_CEILING_CHILD_COUNT + 1
    );
  });

  it("asks for every inventory FK exactly once across the slices", async () => {
    const { db, usageFindMany } = makeFakeDb(
      childInventory(OVER_CEILING_CHILD_COUNT)
    );

    await loadChildUsageByPackId(db, [PACK], ORG);

    const asked = usageFindMany.mock.calls
      .flatMap(([args]) => args.where.OR)
      .filter(isFkArm)
      .flatMap((arm) => arm.agentComponentId.in);
    expect(asked).toHaveLength(OVER_CEILING_CHILD_COUNT + 1);
    expect(new Set(asked)).toEqual(
      new Set(childInventory(OVER_CEILING_CHILD_COUNT).map((row) => row.id))
    );
  });

  it("returns a lane-overlapping row from both statements, and counts it once", async () => {
    const { db, usageFindMany } = makeFakeDb(
      childInventory(OVER_CEILING_CHILD_COUNT)
    );

    const byPack = await loadChildUsageByPackId(db, [PACK], ORG);

    const returned = await Promise.all(
      usageFindMany.mock.results.map(
        (result) => result.value as Promise<UsageRow[]>
      )
    );
    const usageOneCount = returned
      .flat()
      .filter((row) => row.id === "usage-1").length;
    expect(usageOneCount).toBe(2);
    expect(byPack.get(PACK)?.invocations).toBe(12);
  });

  it("returns identical per-pack totals past the budget as below it", async () => {
    const under = makeFakeDb(childInventory(0));
    const over = makeFakeDb(childInventory(OVER_CEILING_CHILD_COUNT));

    const underBudget = await loadChildUsageByPackId(under.db, [PACK], ORG);
    const overBudget = await loadChildUsageByPackId(over.db, [PACK], ORG);

    expect(under.usageFindMany).toHaveBeenCalledTimes(2);
    expect(over.usageFindMany.mock.calls.length).toBeGreaterThan(2);

    const underBucket = underBudget.get(PACK);
    const overBucket = overBudget.get(PACK);
    expect(underBucket?.invocations).toBe(12);
    expect(underBucket?.errors).toBe(3);
    expect(underBucket?.sessionIds.size).toBe(2);
    expect(overBucket?.invocations).toBe(12);
    expect(overBucket?.errors).toBe(3);
    expect(overBucket?.sessionIds.size).toBe(2);
    expect(overBucket?.lastInvokedAt).toEqual(underBucket?.lastInvokedAt);
  });
});

const DETAIL_KIND = "skill";

const DETAIL_OVER_CEILING_ARM_COUNT = 20_000;

const DETAIL_ROWS_PER_SLICE = 15_000;

type DetailUsageRow = {
  id: string;
  lastInvokedAt: Date | null;
  agentSessionId: string;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
};

function detailPrefilter(count: number): IdentityArm[] {
  return Array.from({ length: count }, (_unused, index) => ({
    componentKind: DETAIL_KIND,
    componentKeyNormalized: `detail-key-${index}`,
  }));
}

function makeDetailDb() {
  let callIndex = 0;
  const findMany = vi.fn(
    (args: { where: { OR: IdentityArm[] }; take: number }) => {
      const slice = callIndex;
      callIndex += 1;
      const rows: DetailUsageRow[] = Array.from(
        { length: Math.min(DETAIL_ROWS_PER_SLICE, args.take) },
        (_unused, index) => ({
          id: `row-${slice}-${String(index).padStart(6, "0")}`,
          lastInvokedAt: new Date(2_000_000_000_000 - index * 10 - slice),
          agentSessionId: `session-${index}`,
          componentKind: DETAIL_KIND,
          componentKey: `detail-key-${index}`,
          invocationCount: 1,
        })
      );
      return Promise.resolve(rows);
    }
  );
  return {
    db: {
      agentComponentSessionUsage: { findMany },
    } as unknown as Parameters<typeof loadDetailChildUsageRows>[0],
    findMany,
  };
}

describe("plugin detail child-usage prefilter bind budget (ISS-8932)", () => {
  it("keeps every emitted detail statement inside the reserved bind budget", async () => {
    const { db, findMany } = makeDetailDb();

    await loadDetailChildUsageRows(
      db,
      detailPrefilter(DETAIL_OVER_CEILING_ARM_COUNT),
      ORG
    );

    const widths = findMany.mock.calls.map(([args]) =>
      countPredicateBindParameters(args.where)
    );
    expect(widths.length).toBeGreaterThan(1);
    expect(Math.max(...widths)).toBeLessThanOrEqual(
      INVENTORY_USAGE_ID_CHUNK_SIZE
    );
  });

  it("asks for every detail identity exactly once across the slices", async () => {
    const { db, findMany } = makeDetailDb();

    await loadDetailChildUsageRows(
      db,
      detailPrefilter(DETAIL_OVER_CEILING_ARM_COUNT),
      ORG
    );

    const asked = findMany.mock.calls.flatMap(([args]) => args.where.OR);
    expect(asked).toEqual(detailPrefilter(DETAIL_OVER_CEILING_ARM_COUNT));
  });

  it("re-applies the row cap over the merged slices, keeping the true most-recent rows", async () => {
    const { db, findMany } = makeDetailDb();

    const { rows, truncated } = await loadDetailChildUsageRows(
      db,
      detailPrefilter(DETAIL_OVER_CEILING_ARM_COUNT),
      ORG
    );

    const returned = findMany.mock.calls.length * DETAIL_ROWS_PER_SLICE;
    expect(findMany.mock.calls.length).toBeGreaterThan(1);
    expect(returned).toBeGreaterThan(MAX_ORG_ORPHAN_USAGE_ROWS);

    expect(rows).toHaveLength(MAX_ORG_ORPHAN_USAGE_ROWS);
    expect(truncated).toBe(true);
    const times = rows.map((row) => row.lastInvokedAt?.getTime() ?? -1);
    expect(times).toEqual([...times].sort((a, b) => b - a));
    const retained = new Set(rows.map((row) => row.id));
    for (let slice = 0; slice < findMany.mock.calls.length; slice += 1) {
      expect(retained.has(`row-${slice}-000000`)).toBe(true);
      expect(
        retained.has(
          `row-${slice}-${String(DETAIL_ROWS_PER_SLICE - 1).padStart(6, "0")}`
        )
      ).toBe(false);
    }
  });
});
