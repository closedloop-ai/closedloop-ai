import { vi } from "vitest";
import {
  ensureInventorySpineDefault,
  isOrphanUsageRead,
  type OrphanUsageShape,
  requiresLiveInventoryOwner,
  resolveOrphanUsageGroupBy,
  type WhereClause,
} from "@/__tests__/support/agent-components/usage-lane-doubles";

type NestedUsageFixture = {
  agentSessionId: string;
  invocationCount: number;
  gitBranch?: string;
  usageComponentKind?: string;
  usageComponentKey?: string | null;
  errorCount?: number;
  harness?: string | null;
  lastInvokedAt?: Date | null;
  session?: { artifact?: { organizationId?: string } | null } | null;
};
type UsageGroupRow = {
  agentComponentId: string;
  componentKind: string | null;
  componentKey: string | null;
  agentSessionId: string;
  gitBranch: string;
  harness: string | null;
  _sum: { invocationCount: number; errorCount: number };
  _max: { lastInvokedAt: Date | null };
};
function deriveUsageGroupBy(
  rows: Array<{
    id: string;
    componentKind?: string;
    componentKey?: string | null;
    sessionUsages?: NestedUsageFixture[];
  }>,
  organizationId: string | undefined
): UsageGroupRow[] {
  const groups = new Map<string, UsageGroupRow>();
  for (const row of rows) {
    for (const usage of row.sessionUsages ?? []) {
      if (
        organizationId !== undefined &&
        usage.session?.artifact?.organizationId !== organizationId
      ) {
        continue;
      }
      const gitBranch = usage.gitBranch ?? "";
      const harness = usage.harness ?? null;
      const componentKind =
        usage.usageComponentKind ?? row.componentKind ?? null;
      const componentKey = usage.usageComponentKey ?? row.componentKey ?? null;
      const mapKey = `${row.id}\u0000${componentKind ?? ""}\u0000${componentKey ?? ""}\u0000${usage.agentSessionId}\u0000${gitBranch}\u0000${harness ?? ""}`;
      const lastInvokedAt = usage.lastInvokedAt ?? null;
      const existing = groups.get(mapKey);
      if (existing) {
        existing._sum.invocationCount += usage.invocationCount;
        existing._sum.errorCount += usage.errorCount ?? 0;
        if (
          lastInvokedAt &&
          (!existing._max.lastInvokedAt ||
            lastInvokedAt > existing._max.lastInvokedAt)
        ) {
          existing._max.lastInvokedAt = lastInvokedAt;
        }
      } else {
        groups.set(mapKey, {
          agentComponentId: row.id,
          componentKind,
          componentKey,
          agentSessionId: usage.agentSessionId,
          gitBranch,
          harness,
          _sum: {
            invocationCount: usage.invocationCount,
            errorCount: usage.errorCount ?? 0,
          },
          _max: { lastInvokedAt },
        });
      }
    }
  }
  return [...groups.values()];
}

/**
 * The fake Prisma client {@link buildServiceDb} returns.
 *
 * Delegates are declared as loose mock bags rather than by their vitest `Mock`
 * types, for two reasons. The inferred type is not NAMEABLE outside this package
 * (it reaches into `@vitest/spy`, so `tsc` rejects it as non-portable), and it
 * would not be HONEST anyway: the built object mixes the defaults below,
 * per-case overrides, and two delegates installed at RUNTIME — the ISS-4797
 * inventory spine and the FEA-3467 usage rollup — so an inferred type reports
 * the defaults' shape and silently omits whichever mocks a case actually got.
 * That gap is what forced a per-call-site cast to read a recorded `groupBy`.
 *
 * The two delegates named explicitly are the ones suites reach into; both are
 * guaranteed to carry a `groupBy` by the time this returns. Read their recorded
 * calls through the `usage-lane-doubles` helpers (`inventorySpineCall`,
 * `orphanGroupByCalls`), which take exactly this shape.
 */
export type ServiceDbDouble = Record<string, unknown> & {
  agentComponent: Record<string, unknown>;
  agentComponentSessionUsage: Record<string, unknown>;
};

export function buildServiceDb(
  db: Record<string, unknown>,
  orphanUsage: readonly OrphanUsageShape[] = []
): ServiceDbDouble {
  const dbWithDefaults = {
    agentComponent: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    agentComponentInvocation: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    agentComponentVersion: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    definitionVersion: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    sourceOccurrence: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    sessionDefinitionWrite: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    artifactLink: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    sessionDetail: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    ...db,
  };
  ensureInventorySpineDefault(
    dbWithDefaults.agentComponent as Record<string, unknown>
  );
  const usageDelegate = dbWithDefaults.agentComponentSessionUsage as Record<
    string,
    unknown
  >;
  if (typeof usageDelegate.groupBy !== "function") {
    const inventoryDelegate = dbWithDefaults.agentComponent as {
      findMany: { mock: { results: Array<{ value: unknown }> } };
    };
    usageDelegate.groupBy = vi.fn(
      async (args?: {
        by?: string[];
        where?: {
          agentComponentId?: { in?: string[]; notIn?: string[] };
          session?: { artifact?: { organizationId?: string } };
        };
        take?: number;
      }) => {
        if (isOrphanUsageRead(args?.where)) {
          return resolveOrphanUsageGroupBy(orphanUsage, args);
        }
        const organizationId = args?.where?.session?.artifact?.organizationId;
        const inventoryCall = inventoryDelegate.findMany.mock.results[0];
        const inventoryRows = inventoryCall
          ? ((await inventoryCall.value) as Array<{
              id: string;
              sessionUsages?: NestedUsageFixture[];
            }>)
          : [];
        return deriveUsageGroupBy(
          filterRowsByFkPredicate(inventoryRows, args?.where?.agentComponentId),
          organizationId
        );
      }
    );
  }
  const seededUsageFindMany = usageDelegate.findMany as (args?: {
    where?: WhereClause;
  }) => Promise<unknown[]>;
  usageDelegate.findMany = vi.fn(async (args?: { where?: WhereClause }) =>
    requiresLiveInventoryOwner(args?.where)
      ? []
      : await seededUsageFindMany(args)
  );
  return dbWithDefaults;
}

export function buildComputeTarget(
  id: string,
  userId: string,
  user: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null = {
    id: userId,
    firstName: "Ada",
    lastName: "Lovelace",
    email: `${userId}@example.com`,
  }
) {
  return { id, userId, isCloudSentinel: false, user };
}

export function buildInventoryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "ac-uuid-1",
    organizationId: "org-1",
    computeTargetId: "target-1",
    componentKind: "skill",
    externalComponentId: "skill::my-skill",
    harness: "claude",
    name: "My Skill",
    componentKey: "my-skill",
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    resolvedState: "unresolved",
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSeenAt: new Date("2026-01-10T00:00:00.000Z"),
    computeTarget: buildComputeTarget("target-1", "user-1"),
    sessionUsages: [],
    ...overrides,
  };
}

function filterRowsByFkPredicate<T extends { id: string }>(
  rows: readonly T[],
  idFilter: { in?: string[]; notIn?: string[] } | undefined
): T[] {
  if (!idFilter) {
    return [...rows];
  }
  return rows.filter((row) => {
    if (idFilter.in && !idFilter.in.includes(row.id)) {
      return false;
    }
    if (idFilter.notIn?.includes(row.id)) {
      return false;
    }
    return true;
  });
}

export function buildSentinelComputeTarget(id: string, userId: string) {
  const user = {
    id: userId,
    firstName: "Org",
    lastName: "Owner",
    email: `${userId}@example.com`,
  };
  return { ...buildComputeTarget(id, userId, user), isCloudSentinel: true };
}
