import type { AgentComponentDetailReadOptions } from "./detail-read-options";
import "server-only";

import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import {
  AGENT_COMPONENT_INVENTORY_CAP,
  AgentComponentKind,
  type ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import { buildComponentProperties } from "@repo/api/src/types/agent-component-properties";
import { reduceResolvedState } from "@repo/api/src/types/component-resolution";
import { unionComponentSourceProvenance } from "@repo/api/src/types/component-source";
import { emitLocPerDollarWithLegacy } from "@repo/api/src/utils/loc-per-dollar";
import { withDb } from "@repo/database";
import { computeCohortPerformance } from "../cohort-performance";
import { resolveDetailAuthors } from "../component-authors";
import {
  decodeDetailRouteKey,
  resolveDetailIdentityScope,
} from "../content-hash-identity";
import {
  detailUsageNameKeys,
  usageNameIdentityWhere,
} from "../detail-usage-reads";
import { resolveComponentHarness } from "../harness-attribution";
import {
  resolveDetailHonestSource,
  resolveDetailSourceProjection,
} from "../identity";
import {
  installerUserIdsOf,
  namesForUserIds,
  resolveInstallerNamesByUserId,
} from "../installer-roster";
import {
  loadSessionLocCost,
  locPerDollarForKind,
  locPerDollarUncoveredOperand,
} from "../loc-per-dollar";
import {
  foldOrphanUsageIntoTotals,
  resolveDetailInvocationCounts,
} from "./detail-invocation-counts";
import { buildOrphanOnlyDetail } from "./detail-read-orphan";
import {
  addPerBranchInvocation,
  buildPerBranchInvBySession,
  resolveDetailSessionTabs,
} from "./detail-session-tabs";
import {
  accumulateDetailHarnesses,
  aggregateDetailUsage,
  loadDetailUsageGroups,
} from "./detail-usage-identity";
import {
  emitVersionsTruncated,
  loadComponentVersionHistory,
  resolveVersionScopeKeys,
} from "./detail-version-history";
import { loadAgentComponentInvocationReadPage } from "./invocation-read";
import { ownerCompat } from "./owner-compat";

const MAX_DETAIL_AUTHOR_VERSIONS = AGENT_COMPONENT_INVENTORY_CAP;

type DetailInventoryRow = {
  id: string;
  computeTargetId: string;
  componentKind: string;
  componentKey: string | null;
  externalComponentId: string;
  harness: string | null;
  name: string | null;
  sourceUrl: string | null;
  installPath: string | null;
  packId: string | null;
  scope: string | null;
  projectPath: string | null;
  description: string | null;
  metadata: unknown;
  content: string | null;
  contentHash: string | null;
  resolvedState: ComponentResolvedState;
  variantsTruncated: boolean;
  variantsTruncatedReason: string | null;
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
  computeTarget: {
    id: string;
    userId: string;
    isCloudSentinel: boolean;
  };
};

function buildProvenance(
  inventoryRows: DetailInventoryRow[]
): AgentComponentDetail["provenance"] {
  return inventoryRows.map((row) => ({
    computeTargetId: row.computeTargetId,
    installPath: row.installPath ?? undefined,
    scope: row.scope ?? undefined,
    projectPath: row.projectPath ?? undefined,
  }));
}

function reduceInventoryResolvedState(
  inventoryRows: DetailInventoryRow[]
): ComponentResolvedState {
  return reduceResolvedState(inventoryRows.map((row) => row.resolvedState));
}

function reduceMinDate(
  rows: DetailInventoryRow[],
  field: "firstSeenAt" | "lastSeenAt"
): Date | null {
  return rows.reduce<Date | null>((min, r) => {
    const d = r[field];
    if (!d) {
      return min;
    }
    if (!min || d < min) {
      return d;
    }
    return min;
  }, null);
}

function reduceMaxDate(
  rows: DetailInventoryRow[],
  field: "firstSeenAt" | "lastSeenAt"
): Date | null {
  return rows.reduce<Date | null>((max, r) => {
    const d = r[field];
    if (!d) {
      return max;
    }
    if (!max || d > max) {
      return d;
    }
    return max;
  }, null);
}

async function attachUsageSessionVersions(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  key: string,
  usageSessions: AgentComponentDetail["usageSessions"]
): Promise<AgentComponentDetail["usageSessions"]> {
  const usageSessionIds = usageSessions.map((u) => u.sessionId);
  const nameKeys = detailUsageNameKeys(key, []);
  if (usageSessionIds.length === 0 || nameKeys.length === 0) {
    return usageSessions.map((u) => ({ ...u, versionHash: null }));
  }
  const usageWhere = {
    componentKind: kind,
    ...usageNameIdentityWhere(nameKeys),
    agentSessionId: { in: usageSessionIds },
    session: { artifact: { organizationId } },
  };

  const usageRows = await db.agentComponentSessionUsage.findMany({
    where: usageWhere,
    select: {
      agentSessionId: true,
      componentVersionHash: true,
      definitionVersionId: true,
      lastInvokedAt: true,
      id: true,
    },
    orderBy: [
      { lastInvokedAt: { sort: "desc", nulls: "last" } },
      { id: "asc" },
    ],
  });
  const winningRowBySession = new Map<
    string,
    { componentVersionHash: string | null; definitionVersionId: string | null }
  >();
  for (const r of usageRows) {
    if (!winningRowBySession.has(r.agentSessionId)) {
      winningRowBySession.set(r.agentSessionId, {
        componentVersionHash: r.componentVersionHash,
        definitionVersionId: r.definitionVersionId,
      });
    }
  }

  const definitionVersionIds = Array.from(
    new Set(
      Array.from(winningRowBySession.values())
        .map((row) => row.definitionVersionId)
        .filter((id): id is string => id != null)
    )
  );
  const definitionHashById = new Map<string, string>();
  if (definitionVersionIds.length > 0) {
    const versions = await db.definitionVersion.findMany({
      where: { organizationId, id: { in: definitionVersionIds } },
      select: { id: true, definitionHash: true },
    });
    for (const v of versions) {
      definitionHashById.set(v.id, v.definitionHash);
    }
  }

  return usageSessions.map((u) => {
    const winner = winningRowBySession.get(u.sessionId);
    const dvId = winner?.definitionVersionId ?? null;
    return {
      ...u,
      versionHash: winner?.componentVersionHash ?? null,
      definitionHash: dvId ? (definitionHashById.get(dvId) ?? null) : null,
    };
  });
}

export function getDetailForOrg(
  organizationId: string,
  slug: string,
  readOptions?: AgentComponentDetailReadOptions
): Promise<AgentComponentDetail | null> {
  const identity = decodeDetailRouteKey(slug);
  if (!identity) {
    return Promise.resolve(null);
  }
  const { kind, fingerprint } = identity;

  return withDb(async (db) => {
    const scope = await resolveDetailIdentityScope(
      db,
      organizationId,
      kind,
      fingerprint,
      identity.key
    );
    const { key } = scope;
    if (scope.orphanOnly) {
      return buildOrphanOnlyDetail(
        db,
        organizationId,
        kind,
        key,
        slug,
        scope.keys,
        scope.usageContentScope,
        readOptions
      );
    }

    const liveInventoryWhere = {
      organizationId,
      componentKind: kind,
      uninstalledAt: null,
      ...scope.inventoryWhere,
    };
    const inventoryRows = await db.agentComponent.findMany({
      where: liveInventoryWhere,
      select: {
        id: true,
        computeTargetId: true,
        componentKind: true,
        componentKey: true,
        externalComponentId: true,
        harness: true,
        name: true,
        sourceUrl: true,
        installPath: true,
        packId: true,
        scope: true,
        projectPath: true,
        description: true,
        metadata: true,
        content: true,
        contentHash: true,
        resolvedState: true,
        variantsTruncated: true,
        variantsTruncatedReason: true,
        firstSeenAt: true,
        lastSeenAt: true,
        computeTarget: {
          select: {
            id: true,
            userId: true,
            isCloudSentinel: true,
          },
        },
      },
      orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
    });

    if (inventoryRows.length === 0) {
      return buildOrphanOnlyDetail(
        db,
        organizationId,
        kind,
        key,
        slug,
        scope.keys,
        scope.usageContentScope,
        readOptions
      );
    }

    const typedRows = inventoryRows as DetailInventoryRow[];

    const canonical = typedRows[0];

    const { usageGroups, orphanUsages, orphanTotals, orphanTruncated } =
      await loadDetailUsageGroups({
        organizationId,
        identity: {
          kind,
          key,
          keys: scope.keys,
          inventoryRows: typedRows,
        },
        liveInventoryWhere,
        contentScope: null,
      });

    const provenance = buildProvenance(typedRows);

    const { totalInvocations: linkedInvocations, sessionIdSet } =
      aggregateDetailUsage(usageGroups);

    const { totalInvocations, totalSessionIds } = foldOrphanUsageIntoTotals(
      linkedInvocations,
      sessionIdSet,
      orphanUsages,
      orphanTotals
    );

    const {
      invCountBySession,
      sessionLastInvoked,
      totalInvocations: effectiveTotalInvocations,
      totalSessionIds: effectiveTotalSessionIds,
      sessionIdSet: effectiveSessionIdSet,
      sessionIdSetSampled,
    } = await resolveDetailInvocationCounts({
      kind,
      key,
      organizationId,
      typedRows,
      usageGroups,
      orphanUsages,
      linkedTotalInvocations: totalInvocations,
      linkedTotalSessionIds: totalSessionIds,
      linkedSessionIdSet: sessionIdSet,
      linkedSessionIdSetSampled: orphanTruncated,
    });

    let perBranchInvBySession: Map<string, Map<string, number>> | undefined;
    if (kind !== AgentComponentKind.Plugin) {
      perBranchInvBySession = buildPerBranchInvBySession(usageGroups);
      for (const usage of orphanUsages) {
        addPerBranchInvocation(
          perBranchInvBySession,
          usage.agentSessionId,
          usage.gitBranch,
          usage.invocationCount
        );
      }
    }

    const {
      usageSessions,
      branchesTab,
      branchesTabTruncated,
      sessionsTab,
      sessionsTabTruncated,
      nextCursor: sessionsTabNextCursor,
      logicalSessionCount,
    } = await resolveDetailSessionTabs(
      db,
      organizationId,
      invCountBySession,
      perBranchInvBySession,
      sessionLastInvoked,
      readOptions?.sessionCursor,
      effectiveTotalSessionIds
    );

    const usageSessionsWithVersion = await attachUsageSessionVersions(
      db,
      organizationId,
      kind,
      key,
      usageSessions
    );

    const effectiveSessionIds = [...effectiveSessionIdSet];
    const [locCostBySession, cohortMetrics] = await Promise.all([
      loadSessionLocCost(db, organizationId, effectiveSessionIds),
      computeCohortPerformance(db, organizationId, effectiveSessionIds, {
        cohortSampled: sessionIdSetSampled,
      }),
    ]);
    const locPerDollar = locPerDollarForKind(
      kind,
      effectiveSessionIdSet,
      locCostBySession
    );

    const firstSeenAt =
      reduceMinDate(typedRows, "firstSeenAt") ?? canonical.firstSeenAt;
    const lastSeenAt =
      reduceMaxDate(typedRows, "lastSeenAt") ?? canonical.lastSeenAt;

    const componentKind = canonical.componentKind as AgentComponentKind;
    const componentKey = (canonical.componentKey ?? canonical.name ?? "")
      .toLowerCase()
      .trim();

    const versionKeys = resolveVersionScopeKeys(scope.keys, key);
    const [versionHistory, invocationRows] = await Promise.all([
      loadComponentVersionHistory(
        db,
        organizationId,
        kind,
        versionKeys,
        canonical.contentHash,
        unionComponentSourceProvenance(typedRows, [componentKey])
      ),
      loadAgentComponentInvocationReadPage(db, {
        organizationId,
        kind,
        key,
        inventoryIds: typedRows.map((row) => row.id),
        cursor: readOptions?.invocationCursor,
      }),
    ]);

    const detailHarness = resolveComponentHarness(
      accumulateDetailHarnesses(usageGroups, orphanUsages),
      canonical.harness
    );

    const installerUserIds = installerUserIdsOf(typedRows);
    const installers = namesForUserIds(
      installerUserIds,
      await resolveInstallerNamesByUserId(db, organizationId, installerUserIds)
    );

    const detailAuthors = await resolveDetailAuthors(
      db,
      organizationId,
      kind,
      key,
      MAX_DETAIL_AUTHOR_VERSIONS
    );

    const sourceProjection = resolveDetailSourceProjection(
      typedRows,
      componentKey
    );
    const honestSource = resolveDetailHonestSource(typedRows, componentKey);

    const detail: AgentComponentDetail = {
      id: canonical.id,
      slug,
      name: canonical.name ?? componentKey,
      kind: componentKind,
      sourceType: sourceProjection.sourceType,
      source: sourceProjection.source,
      honestSource,
      harness: detailHarness,
      invocations: effectiveTotalInvocations,
      sessions: logicalSessionCount,
      ...emitLocPerDollarWithLegacy(
        locPerDollar,
        locPerDollarUncoveredOperand(
          kind,
          effectiveSessionIdSet,
          locCostBySession
        )
      ),
      trend: [],
      collaborators: detailAuthors,
      ...ownerCompat(detailAuthors),
      computeTargetIds: inventoryRows.map((r) => r.computeTargetId),
      firstSeenAt: firstSeenAt?.toISOString() ?? "",
      lastSeenAt: lastSeenAt?.toISOString() ?? "",
      properties: buildComponentProperties({
        kind: componentKind,
        path: canonical.installPath ?? canonical.projectPath ?? componentKey,
        metadata: canonical.metadata as Record<string, unknown> | null,
      }),
      prompt: canonical.content ?? null,
      versions: versionHistory.versions,
      ...emitVersionsTruncated(versionHistory, typedRows, versionKeys),
      resolvedState: reduceInventoryResolvedState(typedRows),
      invocationRows,
      sessionsTab,
      sessionsTabTruncated,
      sessionsTabNextCursor,
      branchesTab,
      branchesTabTruncated,
      provenance,
      installers,
      usageSessions: usageSessionsWithVersion,
      ...cohortMetrics,
    };

    return detail;
  });
}
