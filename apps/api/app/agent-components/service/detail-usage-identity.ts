import "server-only";

import { Prisma, withDb } from "@repo/database";
import type { UsageContentScope } from "../content-hash-identity";
import {
  type DetailOrphanUsageRow,
  detailOrphanUsageWhere,
  detailUsageNameKeys,
  fetchDetailOrphanUsageLane,
} from "../detail-usage-reads";
import {
  type DetailUsageTotals,
  fetchDetailUsageTotals,
} from "../detail-usage-totals";
import {
  createHarnessAccumulator,
  foldUsageHarness,
  type HarnessAccumulator,
} from "../harness-attribution";
import { familyIdentitySlug, type UsageGroupRow } from "../identity";
import {
  loadUsageGroupsForInventory,
  loadUsageGroupsLinkedElsewhere,
} from "../org-population";
import { readOrgInventoryIds } from "../org-population-reads";

export type DetailUsageIdentity = {
  kind: string;
  key: string;
  keys: readonly string[];
  inventoryRows: readonly {
    componentKind: string;
    componentKey: string | null;
    name: string | null;
  }[];
};

export function filterUsageGroupsToDetailIdentity(
  usageGroups: UsageGroupRow[],
  identity: DetailUsageIdentity
): UsageGroupRow[] {
  return usageGroups.filter(detailUsageIdentityMatcher(identity));
}

function collectDetailSlugs(identity: DetailUsageIdentity): Set<string> {
  const detailSlugs = new Set<string>();
  const add = (kind: string, candidate: string | null | undefined) => {
    const slug = familyIdentitySlug(kind, candidate);
    if (slug !== undefined) {
      detailSlugs.add(slug);
    }
  };
  add(identity.kind, identity.key);
  for (const candidate of identity.keys) {
    add(identity.kind, candidate);
  }
  for (const row of identity.inventoryRows) {
    add(row.componentKind, row.componentKey ?? row.name);
  }
  return detailSlugs;
}

export function aggregateDetailUsage(usageGroups: UsageGroupRow[]): {
  totalInvocations: number;
  sessionIdSet: Set<string>;
} {
  let totalInvocations = 0;
  const sessionIdSet = new Set<string>();

  for (const group of usageGroups) {
    totalInvocations += group._sum.invocationCount ?? 0;
    sessionIdSet.add(group.agentSessionId);
  }

  return { totalInvocations, sessionIdSet };
}

export function accumulateDetailHarnesses(
  usageGroups: UsageGroupRow[],
  orphanUsages: readonly DetailOrphanUsageRow[]
): HarnessAccumulator {
  const acc = createHarnessAccumulator();
  for (const group of usageGroups) {
    foldUsageHarness(acc, group.harness);
  }
  for (const usage of orphanUsages) {
    foldUsageHarness(acc, usage.harness);
  }
  return acc;
}

export async function loadDetailUsageGroups(params: {
  organizationId: string;
  identity: DetailUsageIdentity;
  liveInventoryWhere: Prisma.AgentComponentWhereInput;
  contentScope: UsageContentScope | null;
}): Promise<DetailUsageLanes> {
  const { identity, liveInventoryWhere, organizationId, contentScope } = params;
  const nameKeys = detailUsageNameKeys(identity.key, identity.keys);
  const {
    inventoryLinked,
    elsewhereLinked,
    orphanUsages,
    orphanTotals,
    orphanTruncated,
  } = await withDb.tx(
    async (tx) => {
      const ownInventoryIds = (
        await tx.agentComponent.findMany({
          where: liveInventoryWhere,
          select: { id: true },
        })
      ).map((row) => row.id);
      const ownIds = new Set(ownInventoryIds);
      const orgInventoryIds = await readOrgInventoryIds(tx, organizationId);
      const otherInventoryIds = orgInventoryIds.filter((id) => !ownIds.has(id));
      const inventoryLane = await loadUsageGroupsForInventory(
        tx,
        organizationId,
        ownInventoryIds,
        {},
        contentScope
      );
      const elsewhereLane = await loadUsageGroupsLinkedElsewhere(
        tx,
        organizationId,
        identity.kind,
        nameKeys,
        otherInventoryIds,
        contentScope
      );
      const orphanLane = await fetchDetailOrphanUsageLane(
        tx,
        organizationId,
        identity.kind,
        identity.key,
        [...identity.keys],
        contentScope
      );
      const totals = await resolveOrphanLaneTotals(
        tx,
        { organizationId, identity, contentScope },
        orphanLane.truncated
      );
      return {
        inventoryLinked: inventoryLane,
        elsewhereLinked: elsewhereLane,
        orphanUsages: orphanLane.rows,
        orphanTotals: totals,
        orphanTruncated: orphanLane.truncated,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS,
    }
  );
  return {
    usageGroups: filterUsageGroupsToDetailIdentity(
      [...inventoryLinked, ...elsewhereLinked],
      identity
    ),
    orphanUsages,
    orphanTotals,
    orphanTruncated,
  };
}

export type DetailUsageLanes = {
  usageGroups: UsageGroupRow[];
  orphanUsages: DetailOrphanUsageRow[];
  orphanTotals: DetailUsageTotals | null;
  orphanTruncated: boolean;
};

export const DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS = 30_000;

function resolveOrphanLaneTotals(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  scope: {
    organizationId: string;
    identity: DetailUsageIdentity;
    contentScope: UsageContentScope | null;
  },
  truncated: boolean
): Promise<DetailUsageTotals | null> {
  if (!truncated) {
    return Promise.resolve(null);
  }
  return fetchDetailUsageTotals(
    db,
    [
      detailOrphanUsageWhere(
        scope.organizationId,
        scope.identity.kind,
        scope.identity.key,
        scope.identity.keys,
        scope.contentScope
      ),
    ],
    { organizationId: scope.organizationId, kind: scope.identity.kind }
  );
}

export function detailUsageIdentityMatcher(
  identity: DetailUsageIdentity
): (group: {
  componentKind?: string | null;
  componentKey?: string | null;
}) => boolean {
  const slugs = collectDetailSlugs(identity);
  return (group) => {
    const ownSlug = familyIdentitySlug(group.componentKind, group.componentKey);
    return slugs.size === 0 || ownSlug === undefined || slugs.has(ownSlug);
  };
}
