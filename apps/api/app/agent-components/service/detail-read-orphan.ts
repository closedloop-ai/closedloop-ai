import type { AgentComponentDetailReadOptions } from "./detail-read-options";
import "server-only";

import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import {
  type AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { buildComponentProperties } from "@repo/api/src/types/agent-component-properties";
import { emitLocPerDollarWithLegacy } from "@repo/api/src/utils/loc-per-dollar";
import { Prisma, withDb } from "@repo/database";
import { computeCohortPerformance } from "../cohort-performance";
import { resolveDetailCollaborators } from "../component-authors";
import type { UsageContentScope } from "../content-hash-identity";
import { resolveDefinitionHashes } from "../definition-hash-resolution";
import {
  type DetailOrphanUsageLanes,
  type DetailOrphanUsageRow,
  type DetailUsageSeenBounds,
  detailUsageLaneWheres,
  fetchDetailOrphanUsageLanes,
  fetchDetailUsageSeenBounds,
  foldUsageSeenBounds,
} from "../detail-usage-reads";
import {
  type DetailUsageTotals,
  fetchDetailUsageTotals,
} from "../detail-usage-totals";
import {
  createHarnessAccumulator,
  foldUsageHarness,
  resolveComponentHarness,
} from "../harness-attribution";
import {
  resolveOrphanHonestSource,
  resolveOrphanSourceType,
} from "../identity";
import {
  loadSessionLocCost,
  locPerDollarForKind,
  locPerDollarUncoveredOperand,
} from "../loc-per-dollar";
import {
  recordSessionLastInvoked,
  resolveDetailSessionTabs,
} from "./detail-session-tabs";
import { DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS } from "./detail-usage-identity";
import { loadAgentComponentInvocationReadPage } from "./invocation-read";
import { ownerCompat } from "./owner-compat";

function deriveOrphanHarness(
  rows: readonly DetailOrphanUsageRow[]
): AgentComponentDetail["harness"] {
  const acc = createHarnessAccumulator();
  for (const row of rows) {
    foldUsageHarness(acc, row.harness);
  }
  return resolveComponentHarness(acc, null);
}

export async function buildOrphanOnlyDetail(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  key: string,
  echoSlug?: string,
  keys: string[] = [],
  contentScope: UsageContentScope | null = null,
  readOptions?: AgentComponentDetailReadOptions
): Promise<AgentComponentDetail | null> {
  const { orphanUsages, seenBounds, totals, truncated } =
    await loadOrphanUsageSnapshot({
      organizationId,
      kind,
      key,
      keys,
      contentScope,
    });
  if (orphanUsages.length === 0) {
    return null;
  }

  const invCountBySession = new Map<string, number>();
  const sessionLastInvoked = new Map<string, Date | null>();
  let foldedInvocations = 0;
  for (const usage of orphanUsages) {
    foldedInvocations += usage.invocationCount;
    const prev = invCountBySession.get(usage.agentSessionId) ?? 0;
    invCountBySession.set(usage.agentSessionId, prev + usage.invocationCount);
    recordSessionLastInvoked(
      sessionLastInvoked,
      usage.agentSessionId,
      usage.lastInvokedAt
    );
  }
  const totalInvocations = totals?.invocations ?? foldedInvocations;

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
    undefined,
    sessionLastInvoked,
    readOptions?.sessionCursor,
    totals?.sessionIds
  );

  const sessionIds = [...invCountBySession.keys()];

  const [
    locCostBySession,
    cohortMetrics,
    invocationRows,
    orphanDefinitionHashById,
  ] = await Promise.all([
    loadSessionLocCost(db, organizationId, sessionIds),
    computeCohortPerformance(db, organizationId, sessionIds, {
      cohortSampled: truncated,
    }),
    loadAgentComponentInvocationReadPage(db, {
      organizationId,
      kind,
      key,
      inventoryIds: [],
      cursor: readOptions?.invocationCursor,
    }),
    resolveDefinitionHashes(
      db,
      organizationId,
      orphanUsages.map((u) => u.definitionVersionId)
    ),
  ]);

  const orphanDefinitionHashes = orphanUsages
    .map((u) =>
      u.definitionVersionId
        ? (orphanDefinitionHashById.get(u.definitionVersionId) ?? null)
        : null
    )
    .filter((h): h is string => h != null);
  const collaborators = await resolveDetailCollaborators(
    db,
    organizationId,
    orphanDefinitionHashes
  );

  const orphanSlug = encodeComponentSlug(kind, key, null);
  const echoedSlug = echoSlug ?? orphanSlug;
  return {
    id: echoedSlug,
    slug: echoedSlug,
    name: key,
    kind: kind as AgentComponentKind,
    sourceType: resolveOrphanSourceType(kind),
    source: key,
    honestSource: resolveOrphanHonestSource(kind, key),
    harness: deriveOrphanHarness(orphanUsages),
    invocations: totalInvocations,
    sessions: logicalSessionCount,
    ...emitLocPerDollarWithLegacy(
      locPerDollarForKind(kind, invCountBySession.keys(), locCostBySession),
      locPerDollarUncoveredOperand(
        kind,
        invCountBySession.keys(),
        locCostBySession
      )
    ),
    trend: [],
    collaborators,
    ...ownerCompat(collaborators),
    computeTargetIds: [],
    firstSeenAt: seenBounds.firstSeenAt?.toISOString() ?? "",
    lastSeenAt: seenBounds.lastSeenAt?.toISOString() ?? "",
    properties: buildComponentProperties({ kind, path: key }),
    prompt: null,
    versions: [],
    resolvedState: ComponentResolvedState.Unresolved,
    invocationRows,
    sessionsTab,
    sessionsTabTruncated,
    sessionsTabNextCursor,
    branchesTab,
    branchesTabTruncated,
    provenance: [],
    usageSessions,
    ...cohortMetrics,
  };
}

function resolveOrphanSeenWindow(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  scope: OrphanUsageScope,
  lanes: DetailOrphanUsageLanes
): Promise<DetailUsageSeenBounds> {
  if (lanes.truncated) {
    return fetchDetailUsageSeenBounds(
      db,
      scope.organizationId,
      scope.kind,
      scope.key,
      scope.keys,
      scope.contentScope
    );
  }
  return Promise.resolve(foldUsageSeenBounds(lanes.rows));
}

function resolveOrphanUsageTotals(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  scope: OrphanUsageScope,
  lanes: DetailOrphanUsageLanes
): Promise<DetailUsageTotals | null> {
  if (!lanes.truncated) {
    return Promise.resolve(null);
  }
  return fetchDetailUsageTotals(
    db,
    [
      {
        OR: detailUsageLaneWheres(
          scope.organizationId,
          scope.kind,
          scope.key,
          scope.keys,
          scope.contentScope
        ),
      },
    ],
    { organizationId: scope.organizationId, kind: scope.kind }
  );
}

type OrphanUsageScope = {
  organizationId: string;
  kind: string;
  key: string;
  keys: string[];
  contentScope: UsageContentScope | null;
};

function loadOrphanUsageSnapshot(scope: OrphanUsageScope): Promise<{
  orphanUsages: DetailOrphanUsageRow[];
  seenBounds: DetailUsageSeenBounds;
  totals: DetailUsageTotals | null;
  truncated: boolean;
}> {
  return withDb.tx(
    async (tx) => {
      const lanes = await fetchDetailOrphanUsageLanes(
        tx,
        scope.organizationId,
        scope.kind,
        scope.key,
        scope.keys,
        scope.contentScope
      );
      const [seenBounds, totals] = await Promise.all([
        resolveOrphanSeenWindow(tx, scope, lanes),
        resolveOrphanUsageTotals(tx, scope, lanes),
      ]);
      return {
        orphanUsages: lanes.rows,
        seenBounds,
        totals,
        truncated: lanes.truncated,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS,
    }
  );
}
