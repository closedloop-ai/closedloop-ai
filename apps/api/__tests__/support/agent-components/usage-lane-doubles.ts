import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import { vi } from "vitest";

export type WhereClause = Record<string, unknown>;

export type UsageSearchOr = readonly {
  componentKind?: string;
  componentKey?: { contains?: string; equals?: string };
  componentKeyNormalized?: string;
}[];

export type OrphanUsageShape = {
  agentSessionId: string;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
  errorCount?: number;
  harness?: string | null;
  firstInvokedAt?: Date | null;
  lastInvokedAt?: Date | null;
  componentVersionHash?: string | null;
  definitionVersionId?: string | null;
};

export function isOrphanUsageRead(where: WhereClause | undefined): boolean {
  if (!where) {
    return false;
  }
  if ("agentComponentId" in where && where.agentComponentId === null) {
    return true;
  }
  if (isUsageWithoutLiveInventoryOr(where.OR)) {
    return true;
  }
  const and = where.AND;
  return Array.isArray(and) && and.some((clause) => isOrphanUsageRead(clause));
}

export const USAGE_WITHOUT_LIVE_INVENTORY_WHERE = {
  OR: [
    { agentComponentId: null },
    { agentComponent: { uninstalledAt: { not: null } } },
  ],
};

function isUsageWithoutLiveInventoryOr(or: unknown): boolean {
  return Array.isArray(or) && or.some(isTombstonedFkArm);
}

function isTombstonedFkArm(arm: unknown): boolean {
  if (arm === null || typeof arm !== "object") {
    return false;
  }
  const relation = (arm as WhereClause).agentComponent;
  if (relation === null || typeof relation !== "object") {
    return false;
  }
  return isNotNullFilter((relation as WhereClause).uninstalledAt);
}

export function requiresLiveInventoryOwner(
  where: WhereClause | undefined
): boolean {
  if (!where) {
    return false;
  }
  const relation = where.agentComponent;
  if (
    relation !== null &&
    typeof relation === "object" &&
    (relation as WhereClause).uninstalledAt === null
  ) {
    return true;
  }
  const and = where.AND;
  return (
    Array.isArray(and) &&
    and.some((clause) => requiresLiveInventoryOwner(clause as WhereClause))
  );
}

export function orphanFixtureFindMany<T>(
  rows: readonly T[],
  where: WhereClause | undefined
): T[] {
  return requiresLiveInventoryOwner(where) ? [] : [...rows];
}

export function isIdentitySpineRead(by: string[] | undefined): boolean {
  return by !== undefined && by.length === 2;
}

export function matchesUsageSearchOr(
  row: { componentKind: string | null; componentKey: string | null },
  or: UsageSearchOr | undefined
): boolean {
  if (!or) {
    return true;
  }
  if (row.componentKey === null) {
    return true;
  }
  const rowKey = row.componentKey.toLowerCase();
  return or.some((arm) => {
    if (
      arm.componentKind !== undefined &&
      arm.componentKind !== row.componentKind
    ) {
      return false;
    }
    if (arm.componentKey?.contains !== undefined) {
      return rowKey.includes(arm.componentKey.contains.toLowerCase());
    }
    if (arm.componentKeyNormalized !== undefined) {
      return (
        normalizeComponentKey(row.componentKey) === arm.componentKeyNormalized
      );
    }
    if (arm.componentKey?.equals !== undefined) {
      return rowKey === arm.componentKey.equals.toLowerCase();
    }
    return true;
  });
}

export function matchesOrphanWhere(
  row: {
    componentKind: string;
    componentKey: string;
    lastInvokedAt?: Date | null;
  },
  where: WhereClause | undefined
): boolean {
  if (!where) {
    return true;
  }
  if (requiresLiveInventoryOwner(where)) {
    return false;
  }
  if (!matchesUsageWindow(row.lastInvokedAt ?? null, where.lastInvokedAt)) {
    return false;
  }
  const and = where.AND;
  if (
    Array.isArray(and) &&
    !and.every((clause) => matchesOrphanWhere(row, clause as WhereClause))
  ) {
    return false;
  }
  const kindFilter = where.componentKind as
    | { in?: string[] }
    | string
    | undefined;
  if (typeof kindFilter === "string" && kindFilter !== row.componentKind) {
    return false;
  }
  if (
    typeof kindFilter === "object" &&
    kindFilter?.in &&
    !kindFilter.in.includes(row.componentKind)
  ) {
    return false;
  }
  const keyFilter = where.componentKey as { in?: string[] } | undefined;
  if (keyFilter?.in && !keyFilter.in.includes(row.componentKey)) {
    return false;
  }
  const foldedKeyFilter = where.componentKeyNormalized as
    | { in?: string[] }
    | undefined;
  if (
    foldedKeyFilter?.in &&
    !foldedKeyFilter.in.includes(normalizeComponentKey(row.componentKey))
  ) {
    return false;
  }
  if (isUsageWithoutLiveInventoryOr(where.OR)) {
    return true;
  }
  return matchesUsageSearchOr(row, where.OR as UsageSearchOr | undefined);
}

export function aggregateOrphanGroups(rows: readonly OrphanUsageShape[]) {
  const groups = new Map<
    string,
    {
      componentKind: string;
      componentKey: string;
      agentSessionId: string;
      harness: string | null;
      componentVersionHash: string | null;
      definitionVersionId: string | null;
      _sum: { invocationCount: number | null; errorCount: number | null };
      _min: { firstInvokedAt: Date | null };
      _max: { lastInvokedAt: Date | null };
    }
  >();
  for (const row of rows) {
    const harness = row.harness ?? null;
    const key = [
      row.componentKind,
      row.componentKey,
      row.agentSessionId,
      harness ?? "",
      row.componentVersionHash ?? "",
    ].join("\u0000");
    const existing = groups.get(key);
    if (existing) {
      existing._sum.invocationCount =
        (existing._sum.invocationCount ?? 0) + row.invocationCount;
      existing._sum.errorCount =
        (existing._sum.errorCount ?? 0) + (row.errorCount ?? 0);
      existing._min.firstInvokedAt = earlierOf(
        existing._min.firstInvokedAt,
        row.firstInvokedAt ?? null
      );
      existing._max.lastInvokedAt = laterOf(
        existing._max.lastInvokedAt,
        row.lastInvokedAt ?? null
      );
      continue;
    }
    groups.set(key, {
      componentKind: row.componentKind,
      componentKey: row.componentKey,
      agentSessionId: row.agentSessionId,
      harness,
      componentVersionHash: row.componentVersionHash ?? null,
      definitionVersionId: row.definitionVersionId ?? null,
      _sum: {
        invocationCount: row.invocationCount,
        errorCount: row.errorCount ?? 0,
      },
      _min: { firstInvokedAt: row.firstInvokedAt ?? null },
      _max: { lastInvokedAt: row.lastInvokedAt ?? null },
    });
  }
  return [...groups.values()];
}

export function sortByRecency<T>(
  rows: readonly T[],
  recencyOf: (row: T) => Date | null
): T[] {
  return [...rows].sort(
    (a, b) => recencyRank(recencyOf(b)) - recencyRank(recencyOf(a))
  );
}

export function recencyRank(value: Date | null): number {
  return value === null ? Number.NEGATIVE_INFINITY : value.getTime();
}

export function takeRows<T>(rows: readonly T[], take: number | undefined): T[] {
  return take === undefined ? [...rows] : rows.slice(0, take);
}

export function resolveOrphanUsageGroupBy(
  rows: readonly OrphanUsageShape[],
  args: { by?: string[]; where?: WhereClause; take?: number } | undefined
) {
  return takeRows(
    orderAggregatedGroups(
      aggregateOrphanGroups(
        rows.filter((row) => matchesOrphanWhere(row, args?.where))
      )
    ),
    args?.take
  );
}

export const REMOVED_ROW_CEILING = 32_000;

export function detailOrphanRowRead(
  rows: readonly OrphanUsageShape[],
  args?: { where?: WhereClause; take?: number }
) {
  const matching = rows.filter((row) => matchesOrphanWhere(row, args?.where));
  const ordered = sortByRecency(matching, (row) => row.lastInvokedAt ?? null);
  return takeRows(ordered, args?.take).map((row) => ({
    agentSessionId: row.agentSessionId,
    componentKind: row.componentKind,
    componentKey: row.componentKey,
    invocationCount: row.invocationCount,
    errorCount: row.errorCount ?? 0,
    harness: row.harness ?? null,
    firstInvokedAt: row.firstInvokedAt ?? null,
    lastInvokedAt: row.lastInvokedAt ?? null,
    componentVersionHash: row.componentVersionHash ?? null,
    definitionVersionId: row.definitionVersionId ?? null,
    gitBranch: "",
  }));
}

export function detailSeenBoundsAggregate(
  rows: readonly OrphanUsageShape[],
  args?: { where?: { OR?: WhereClause[] } }
) {
  const lanes = args?.where?.OR ?? [];
  let firstInvokedAt: Date | null = null;
  let lastInvokedAt: Date | null = null;
  for (const row of rows) {
    if (!lanes.some((lane) => matchesOrphanWhere(row, lane))) {
      continue;
    }
    firstInvokedAt = earlierOf(firstInvokedAt, row.firstInvokedAt ?? null);
    lastInvokedAt = laterOf(lastInvokedAt, row.lastInvokedAt ?? null);
  }
  return { _min: { firstInvokedAt }, _max: { lastInvokedAt } };
}

export type LaneGroupByArgs = {
  by?: string[];
  where?: WhereClause;
  take?: number;
  orderBy?: unknown;
};

export function orphanGroupByCalls(
  usageDelegate: Record<string, unknown>
): LaneGroupByArgs[] {
  const groupBy = usageDelegate.groupBy as
    | { mock?: { calls: unknown[][] } }
    | undefined;
  const calls = groupBy?.mock?.calls ?? [];
  const args = calls.map(([first]) => first as LaneGroupByArgs | undefined);
  return args.filter((entry): entry is LaneGroupByArgs =>
    isOrphanUsageRead(entry?.where)
  );
}

export function ensureInventorySpineDefault(
  inventoryDelegate: Record<string, unknown>
): void {
  if (typeof inventoryDelegate.groupBy !== "function") {
    inventoryDelegate.groupBy = vi.fn().mockResolvedValue([]);
  }
}

export function inventorySpineCall(
  inventoryDelegate: Record<string, unknown>
): LaneGroupByArgs | undefined {
  const groupBy = inventoryDelegate.groupBy as
    | { mock?: { calls: unknown[][] } }
    | undefined;
  const [firstCall] = groupBy?.mock?.calls ?? [];
  return firstCall?.[0] as LaneGroupByArgs | undefined;
}

export function orphanUsageFindManyCalls(findMany: {
  mock: { calls: unknown[][] };
}): unknown[][] {
  return findMany.mock.calls.filter(([args]) =>
    (
      (args as { where?: Record<string, unknown> })?.where?.AND as
        | Record<string, unknown>[]
        | undefined
    )?.some((clause) =>
      (clause.OR as Record<string, unknown>[] | undefined)?.some(
        (arm) => arm.agentComponentId === null
      )
    )
  );
}

export function orgWideInventoryReads(
  inventoryDelegate: { mock?: { calls: unknown[][] } } | undefined
): unknown[] {
  return (inventoryDelegate?.mock?.calls ?? []).filter(
    ([args]) =>
      (args as { where?: Record<string, unknown> } | undefined)?.where
        ?.componentKind === undefined
  );
}

export function earlierOf(left: Date | null, right: Date | null): Date | null {
  if (left === null || right === null) {
    return left ?? right;
  }
  return left <= right ? left : right;
}

export function laterOf(left: Date | null, right: Date | null): Date | null {
  if (left === null || right === null) {
    return left ?? right;
  }
  return left >= right ? left : right;
}

function isNotNullFilter(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    "not" in value &&
    (value as { not: unknown }).not === null
  );
}

function compareRecencyDescNullsFirst(a: Date | null, b: Date | null): number {
  if (a === null) {
    return b === null ? 0 : -1;
  }
  if (b === null) {
    return 1;
  }
  return b.getTime() - a.getTime();
}

function matchesUsageWindow(
  lastInvokedAt: Date | null,
  bound: unknown
): boolean {
  if (bound === undefined || bound === null || typeof bound !== "object") {
    return true;
  }
  const { gte, lte } = bound as { gte?: Date; lte?: Date };
  if (gte === undefined && lte === undefined) {
    return true;
  }
  if (lastInvokedAt === null) {
    return false;
  }
  if (gte !== undefined && lastInvokedAt < gte) {
    return false;
  }
  return !(lte !== undefined && lastInvokedAt > lte);
}

function orderAggregatedGroups<
  T extends {
    componentKind: string;
    componentKey: string;
    agentSessionId: string;
    _max: { lastInvokedAt: Date | null };
  },
>(groups: T[]): T[] {
  return [...groups].sort((a, b) => {
    const byRecency = compareRecencyDescNullsFirst(
      a._max.lastInvokedAt,
      b._max.lastInvokedAt
    );
    if (byRecency !== 0) {
      return byRecency;
    }
    if (a.componentKind !== b.componentKind) {
      return a.componentKind < b.componentKind ? -1 : 1;
    }
    if (a.componentKey !== b.componentKey) {
      return a.componentKey < b.componentKey ? -1 : 1;
    }
    if (a.agentSessionId === b.agentSessionId) {
      return 0;
    }
    return a.agentSessionId < b.agentSessionId ? -1 : 1;
  });
}
