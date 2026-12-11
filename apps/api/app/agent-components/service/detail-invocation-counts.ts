import "server-only";

import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { Prisma, withDb } from "@repo/database";
import type { DetailOrphanUsageRow } from "../detail-usage-reads";
import {
  type DetailUsageTotals,
  fetchDetailUsageTotals,
} from "../detail-usage-totals";
import type { UsageGroupRow } from "../identity";
import {
  buildChildIdentityPackLookup,
  detailChildUsageStatementWheres,
  loadDetailChildIdentityLookup,
  loadDetailChildUsageRows,
} from "../plugin-child-usage";
import {
  buildInvCountBySession,
  buildSessionLastInvokedMap,
  recordSessionLastInvoked,
} from "./detail-session-tabs";
import { DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS } from "./detail-usage-identity";

async function buildPluginChildInvocationCounts(
  organizationId: string,
  inventoryRows: readonly { packId: string | null }[],
  identityKey: string
): Promise<DetailInvocationCounts> {
  const candidatePacks = new Set<string>();
  for (const row of inventoryRows) {
    if (row.packId) {
      candidatePacks.add(row.packId);
    }
  }
  if (identityKey) {
    candidatePacks.add(identityKey);
  }
  const bySession = new Map<string, number>();
  const sessionLastInvoked = new Map<string, Date | null>();
  if (candidatePacks.size === 0) {
    return foldInvocationCounts(
      bySession,
      sessionLastInvoked,
      NO_PLUGIN_CHILD_USAGE
    );
  }
  const child = await withDb.tx(
    (tx) =>
      readPluginChildUsage(
        tx,
        organizationId,
        candidatePacks,
        bySession,
        sessionLastInvoked
      ),
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS,
    }
  );
  return foldInvocationCounts(bySession, sessionLastInvoked, child);
}

function foldInvocationCounts(
  invCountBySession: Map<string, number>,
  sessionLastInvoked: Map<string, Date | null>,
  child: PluginChildUsageRead
): DetailInvocationCounts {
  const { totals, truncated } = child;
  let foldedInvocations = 0;
  for (const count of invCountBySession.values()) {
    foldedInvocations += count;
  }
  return {
    invCountBySession,
    sessionLastInvoked,
    totalInvocations: totals?.invocations ?? foldedInvocations,
    totalSessionIds: totals?.sessionIds ?? new Set(invCountBySession.keys()),
    sessionIdSet: new Set(invCountBySession.keys()),
    sessionIdSetSampled: truncated,
  };
}

export function foldOrphanUsageIntoTotals(
  linkedInvocations: number,
  sessionIdSet: Set<string>,
  orphanUsages: readonly DetailOrphanUsageRow[],
  totals: DetailUsageTotals | null
): { totalInvocations: number; totalSessionIds: Set<string> } {
  let foldedInvocations = linkedInvocations;
  for (const usage of orphanUsages) {
    foldedInvocations += usage.invocationCount;
    sessionIdSet.add(usage.agentSessionId);
  }
  if (!totals) {
    return {
      totalInvocations: foldedInvocations,
      totalSessionIds: sessionIdSet,
    };
  }
  for (const sessionId of sessionIdSet) {
    totals.sessionIds.add(sessionId);
  }
  return {
    totalInvocations: linkedInvocations + totals.invocations,
    totalSessionIds: totals.sessionIds,
  };
}

export type DetailInvocationCounts = {
  invCountBySession: Map<string, number>;
  sessionLastInvoked: Map<string, Date | null>;
  totalInvocations: number;
  totalSessionIds: ReadonlySet<string>;
  sessionIdSet: Set<string>;
  sessionIdSetSampled: boolean;
};

export function resolveDetailInvocationCounts(params: {
  kind: string;
  key: string;
  organizationId: string;
  typedRows: readonly { packId: string | null }[];
  usageGroups: UsageGroupRow[];
  orphanUsages: readonly DetailOrphanUsageRow[];
  linkedTotalInvocations: number;
  linkedTotalSessionIds: ReadonlySet<string>;
  linkedSessionIdSet: Set<string>;
  linkedSessionIdSetSampled: boolean;
}): Promise<DetailInvocationCounts> {
  if (params.kind === AgentComponentKind.Plugin) {
    return buildPluginChildInvocationCounts(
      params.organizationId,
      params.typedRows,
      params.key
    );
  }

  const invCountBySession = buildInvCountBySession(params.usageGroups);
  const sessionLastInvoked = buildSessionLastInvokedMap(params.usageGroups);
  for (const usage of params.orphanUsages) {
    const prev = invCountBySession.get(usage.agentSessionId) ?? 0;
    invCountBySession.set(usage.agentSessionId, prev + usage.invocationCount);
    recordSessionLastInvoked(
      sessionLastInvoked,
      usage.agentSessionId,
      usage.lastInvokedAt
    );
  }
  return Promise.resolve({
    invCountBySession,
    sessionLastInvoked,
    totalInvocations: params.linkedTotalInvocations,
    totalSessionIds: params.linkedTotalSessionIds,
    sessionIdSet: params.linkedSessionIdSet,
    sessionIdSetSampled: params.linkedSessionIdSetSampled,
  });
}

async function readPluginChildUsage(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  candidatePacks: ReadonlySet<string>,
  invCountBySession: Map<string, number>,
  sessionLastInvoked: Map<string, Date | null>
): Promise<PluginChildUsageRead> {
  const { packIdsByIdentity, identityPrefilter } =
    await loadDetailChildIdentityLookup(
      db,
      [...candidatePacks],
      organizationId
    );
  if (identityPrefilter.length === 0) {
    return NO_PLUGIN_CHILD_USAGE;
  }
  const belongsToPlugin = buildChildIdentityPackLookup(packIdsByIdentity);
  const childUsage = await loadDetailChildUsageRows(
    db,
    identityPrefilter,
    organizationId
  );
  for (const usage of childUsage.rows) {
    if (!belongsToPlugin(usage.componentKind, usage.componentKey)) {
      continue;
    }
    const prev = invCountBySession.get(usage.agentSessionId) ?? 0;
    invCountBySession.set(usage.agentSessionId, prev + usage.invocationCount);
    recordSessionLastInvoked(
      sessionLastInvoked,
      usage.agentSessionId,
      usage.lastInvokedAt
    );
  }
  return {
    totals: childUsage.truncated
      ? await fetchDetailUsageTotals(
          db,
          detailChildUsageStatementWheres(identityPrefilter, organizationId),
          { organizationId, kind: AgentComponentKind.Plugin },
          belongsToPlugin
        )
      : null,
    truncated: childUsage.truncated,
  };
}

type PluginChildUsageRead = {
  totals: DetailUsageTotals | null;
  truncated: boolean;
};

const NO_PLUGIN_CHILD_USAGE: PluginChildUsageRead = {
  totals: null,
  truncated: false,
};
