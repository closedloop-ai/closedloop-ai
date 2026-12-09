import "server-only";

import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import type { Prisma, withDb } from "@repo/database";
import {
  type UsageContentScope,
  usageContentScopeWhere,
} from "./content-hash-identity";
import {
  DetailUsageAggregateFailedEvent,
  reportDetailUsageAggregateFailure,
} from "./detail-usage-failure-telemetry";
import {
  MAX_ORG_ORPHAN_USAGE_ROWS,
  usageWithoutLiveInventoryWhere,
} from "./plugin-child-usage";

export type DetailOrphanUsageRow = {
  agentSessionId: string;
  invocationCount: number;
  harness: string | null;
  gitBranch: string;
  definitionVersionId: string | null;
  componentVersionHash: string | null;
  firstInvokedAt: Date | null;
  lastInvokedAt: Date | null;
};

export function fetchDetailOrphanUsage(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  key: string,
  keys: string[] = [],
  contentScope: UsageContentScope | null = null
): Promise<DetailOrphanUsageRow[]> {
  return db.agentComponentSessionUsage.findMany({
    where: detailOrphanUsageWhere(
      organizationId,
      kind,
      key,
      keys,
      contentScope
    ),
    select: {
      agentSessionId: true,
      invocationCount: true,
      harness: true,
      gitBranch: true,
      definitionVersionId: true,
      componentVersionHash: true,
      firstInvokedAt: true,
      lastInvokedAt: true,
    },
    orderBy: [
      { lastInvokedAt: { sort: "desc", nulls: "last" } },
      { id: "asc" },
    ],
    take: MAX_ORG_ORPHAN_USAGE_ROWS,
  });
}

export function fetchDetailLiveInventoryUsage(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  identityWhere: Prisma.AgentComponentSessionUsageWhereInput | null
): Promise<DetailOrphanUsageRow[]> {
  if (!identityWhere) {
    return Promise.resolve([]);
  }
  return db.agentComponentSessionUsage.findMany({
    where: detailLiveInventoryUsageWhere(organizationId, kind, identityWhere),
    select: {
      agentSessionId: true,
      invocationCount: true,
      harness: true,
      gitBranch: true,
      definitionVersionId: true,
      componentVersionHash: true,
      firstInvokedAt: true,
      lastInvokedAt: true,
    },
    orderBy: [
      { lastInvokedAt: { sort: "desc", nulls: "last" } },
      { id: "asc" },
    ],
    take: MAX_ORG_ORPHAN_USAGE_ROWS,
  });
}

export function detailUsageNameKeys(
  key: string,
  keys: readonly string[]
): string[] {
  const named = keys.length > 0 ? [...keys] : [key];
  return named.filter((name) => normalizeComponentKey(name).length > 0);
}

export function foldedIdentityKeys(names: readonly string[]): string[] {
  return [
    ...new Set(
      names
        .map((name) => normalizeComponentKey(name))
        .filter((folded) => folded.length > 0)
    ),
  ];
}

export function usageNameIdentityWhere(
  nameKeys: readonly string[]
): Prisma.AgentComponentSessionUsageWhereInput {
  return { componentKeyNormalized: { in: foldedIdentityKeys(nameKeys) } };
}

export function detailOrphanUsageWhere(
  organizationId: string,
  kind: string,
  key: string,
  keys: readonly string[],
  contentScope: UsageContentScope | null
): Prisma.AgentComponentSessionUsageWhereInput {
  const nameKeys = detailUsageNameKeys(key, keys);
  const identityWhere: Prisma.AgentComponentSessionUsageWhereInput[] = [
    usageWithoutLiveInventoryWhere(),
  ];
  if (nameKeys.length > 0) {
    identityWhere.push(usageNameIdentityWhere(nameKeys));
  }
  const contentWhere = usageContentScopeWhere(contentScope);
  if (contentWhere) {
    identityWhere.push(contentWhere);
  }
  return {
    componentKind: kind,
    AND: identityWhere,
    session: {
      artifact: {
        organizationId,
      },
    },
  };
}

export function detailLiveInventoryUsageWhere(
  organizationId: string,
  kind: string,
  identityWhere: Prisma.AgentComponentSessionUsageWhereInput
): Prisma.AgentComponentSessionUsageWhereInput {
  return {
    agentComponent: { uninstalledAt: null },
    componentKind: kind,
    AND: [identityWhere],
    session: {
      artifact: {
        organizationId,
      },
    },
  };
}

export function usedOnlyUsageIdentityWhere(
  key: string,
  keys: readonly string[],
  contentScope: UsageContentScope | null
): UsedOnlyUsageIdentity {
  const nameKeys = detailUsageNameKeys(key, keys);
  if (nameKeys.length > 0) {
    return {
      where: usageNameIdentityWhere(nameKeys),
      orphanContentScope: null,
    };
  }
  return {
    where: usageContentScopeWhere(contentScope) ?? null,
    orphanContentScope: contentScope,
  };
}

export type UsedOnlyUsageIdentity = {
  where: Prisma.AgentComponentSessionUsageWhereInput | null;
  orphanContentScope: UsageContentScope | null;
};

export type DetailUsageSeenBounds = {
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
};

export async function fetchDetailUsageSeenBounds(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  key: string,
  keys: readonly string[] = [],
  contentScope: UsageContentScope | null = null
): Promise<DetailUsageSeenBounds> {
  const lanes = detailUsageLaneWheres(
    organizationId,
    kind,
    key,
    keys,
    contentScope
  );
  try {
    const bounds = await db.agentComponentSessionUsage.aggregate({
      where: { OR: lanes },
      _min: { firstInvokedAt: true },
      _max: { lastInvokedAt: true },
    });
    return {
      firstSeenAt: bounds._min.firstInvokedAt ?? null,
      lastSeenAt: bounds._max.lastInvokedAt ?? null,
    };
  } catch (error) {
    reportDetailUsageAggregateFailure(
      DetailUsageAggregateFailedEvent.SeenBounds,
      organizationId,
      {
        contentScoped:
          usedOnlyUsageIdentityWhere(key, keys, contentScope)
            .orphanContentScope != null,
        error: error instanceof Error ? error.message : String(error),
        kind,
        laneCount: lanes.length,
      }
    );
    return { firstSeenAt: null, lastSeenAt: null };
  }
}

export type DetailOrphanUsageLanes = {
  rows: DetailOrphanUsageRow[];
  truncated: boolean;
};

export async function fetchDetailOrphanUsageLanes(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  key: string,
  keys: string[] = [],
  contentScope: UsageContentScope | null = null
): Promise<DetailOrphanUsageLanes> {
  const identity = usedOnlyUsageIdentityWhere(key, keys, contentScope);
  const [orphanLane, liveInventoryUsages] = await Promise.all([
    fetchDetailOrphanUsageLane(
      db,
      organizationId,
      kind,
      key,
      keys,
      identity.orphanContentScope
    ),
    fetchDetailLiveInventoryUsage(db, organizationId, kind, identity.where),
  ]);
  return {
    rows: [...orphanLane.rows, ...liveInventoryUsages],
    truncated:
      orphanLane.truncated ||
      liveInventoryUsages.length >= MAX_ORG_ORPHAN_USAGE_ROWS,
  };
}

export async function fetchDetailOrphanUsageLane(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  key: string,
  keys: string[] = [],
  contentScope: UsageContentScope | null = null
): Promise<DetailOrphanUsageLanes> {
  const rows = await fetchDetailOrphanUsage(
    db,
    organizationId,
    kind,
    key,
    keys,
    contentScope
  );
  return { rows, truncated: rows.length >= MAX_ORG_ORPHAN_USAGE_ROWS };
}

export function foldUsageSeenBounds(
  rows: readonly DetailOrphanUsageRow[]
): DetailUsageSeenBounds {
  let firstSeenAt: Date | null = null;
  let lastSeenAt: Date | null = null;
  for (const row of rows) {
    if (
      row.firstInvokedAt &&
      (!firstSeenAt || row.firstInvokedAt < firstSeenAt)
    ) {
      firstSeenAt = row.firstInvokedAt;
    }
    if (row.lastInvokedAt && (!lastSeenAt || row.lastInvokedAt > lastSeenAt)) {
      lastSeenAt = row.lastInvokedAt;
    }
  }
  return { firstSeenAt, lastSeenAt };
}

export function detailUsageLaneWheres(
  organizationId: string,
  kind: string,
  key: string,
  keys: readonly string[],
  contentScope: UsageContentScope | null
): Prisma.AgentComponentSessionUsageWhereInput[] {
  const identity = usedOnlyUsageIdentityWhere(key, keys, contentScope);
  const lanes: Prisma.AgentComponentSessionUsageWhereInput[] = [
    detailOrphanUsageWhere(
      organizationId,
      kind,
      key,
      keys,
      identity.orphanContentScope
    ),
  ];
  if (identity.where) {
    lanes.push(
      detailLiveInventoryUsageWhere(organizationId, kind, identity.where)
    );
  }
  return lanes;
}
