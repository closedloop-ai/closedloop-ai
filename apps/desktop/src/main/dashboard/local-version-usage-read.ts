import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type {
  AgentComponentUsageAttribution,
  AgentComponentVersionUsage,
  AgentComponentVersionUsageResponse,
} from "@repo/api/src/types/agent-component-version-usage";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { EMPTY_COHORT_DELIVERY_METRICS } from "@repo/api/src/types/analytics";
import { resolveSessionTokenTotal } from "@repo/api/src/utils/session-token-total";
import {
  EMPTY_VERSION_SPEND,
  foldVersionSpend,
  type VersionSpend,
  type VersionSpendMember,
} from "@repo/api/src/utils/version-spend";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { getSharedAgentSessionsWithLocCostByIds } from "../session/shared-agent-sessions-api.js";
import {
  rawKeyInClause,
  versionHashScopeClause,
} from "./hash-scope-predicates.js";
import {
  type AgentComponentsReadPrisma,
  matchingUsageRawKeys,
  resolveDetailInventoryScope,
} from "./shared-agent-components-api.js";
import { locPerDollarForKind } from "./shared-agent-components-loc-per-dollar.js";

export type LocalVersionUsageScope = {
  prisma: AgentComponentsReadPrisma;
  slug: string;
  versionHashes: readonly string[];
  sessionSource?: AgentSessionSyncSource | null;
};

type VersionRow = { content_hash: string | null; content: string | null };
type UsageAggregate = {
  invocations: bigint | number | null;
  session_count: bigint | number | null;
};
type PartitionRow = UsageAggregate & { has_version: bigint | number | null };
type SessionIdRow = { session_id: string };

function toCount(value: bigint | number | null | undefined): number {
  return typeof value === "bigint" ? Number(value) : (value ?? 0);
}

export async function readAgentComponentVersionUsageLocal(
  scope: LocalVersionUsageScope
): Promise<AgentComponentVersionUsageResponse | null> {
  const { prisma, slug, sessionSource } = scope;
  const inventoryScope = await resolveDetailInventoryScope(prisma, slug);
  if (!inventoryScope || inventoryScope.inventoryRows.length === 0) {
    return null;
  }
  const { parts } = inventoryScope;
  const rawUsageKeys = await matchingUsageRawKeys(
    prisma,
    parts.kind,
    parts.key
  );
  const usageKeyIn = rawKeyInClause(rawUsageKeys);

  const versionRows = await prisma.client.$queryRawUnsafe<VersionRow[]>(
    `SELECT content_hash, content
       FROM agent_component_versions
      WHERE component_kind = ?
        AND lower(trim(component_key)) = ?`,
    parts.kind,
    (parts.key ?? "").toLowerCase().trim()
  );
  const contentByHash = new Map<string, string | null>();
  for (const row of versionRows) {
    if (row.content_hash) {
      contentByHash.set(row.content_hash, row.content);
    }
  }

  const entries: AgentComponentVersionUsage[] = [];
  for (const hash of scope.versionHashes) {
    entries.push(
      await readOneVersionEntry({
        prisma,
        kind: parts.kind,
        usageKeyIn,
        hash,
        content: contentByHash.get(hash),
        known: contentByHash.has(hash),
        sessionSource,
      })
    );
  }

  return {
    entries,
    attribution: await readAttribution(prisma, parts.kind, usageKeyIn),
  };
}

type OneVersionRequest = {
  prisma: AgentComponentsReadPrisma;
  kind: string;
  usageKeyIn: { clause: string; params: string[] };
  hash: string;
  content: string | null | undefined;
  known: boolean;
  sessionSource?: AgentSessionSyncSource | null;
};

function notComputedEntry(hash: string): AgentComponentVersionUsage {
  return {
    hash,
    invocations: null,
    sessions: null,
    locPerDollar: null,
    truncated: false,
    ...EMPTY_COHORT_DELIVERY_METRICS,
    ...EMPTY_VERSION_SPEND,
  };
}

export function localVersionSpend(
  sessionIds: readonly string[],
  items: readonly AgentSessionListItem[],
  locCost: Map<string, { cost: number; costMeasured: boolean }>
): VersionSpend {
  const itemById = new Map(items.map((item) => [item.externalSessionId, item]));
  const members: VersionSpendMember[] = [];
  for (const sessionId of new Set(sessionIds)) {
    const item = itemById.get(sessionId);
    const entry = locCost.get(sessionId);
    members.push({
      tokens: item
        ? resolveSessionTokenTotal({
            input: item.inputTokens,
            output: item.outputTokens,
            cacheRead: item.cacheReadTokens,
            cacheWrite: item.cacheWriteTokens,
          })
        : null,
      costUsd: entry?.costMeasured ? entry.cost : null,
    });
  }
  return foldVersionSpend(members);
}

async function readOneVersionEntry(
  request: OneVersionRequest
): Promise<AgentComponentVersionUsage> {
  const { prisma, kind, usageKeyIn, hash } = request;
  const scopeHash = request.known
    ? usageScopeHashForContent(request.content, kind)
    : null;
  if (!scopeHash) {
    return notComputedEntry(hash);
  }
  const versionScope = versionHashScopeClause(scopeHash);
  const [aggregate] = await prisma.client.$queryRawUnsafe<UsageAggregate[]>(
    `SELECT COALESCE(SUM(invocations), 0) AS invocations,
            COUNT(DISTINCT session_id) AS session_count
       FROM agent_component_session_usage
      WHERE component_kind = ?
        AND ${usageKeyIn.clause}${versionScope.clause}`,
    kind,
    ...usageKeyIn.params,
    ...versionScope.params
  );
  const sessionRows = await prisma.client.$queryRawUnsafe<SessionIdRow[]>(
    `SELECT DISTINCT session_id
       FROM agent_component_session_usage
      WHERE component_kind = ?
        AND ${usageKeyIn.clause}${versionScope.clause}`,
    kind,
    ...usageKeyIn.params,
    ...versionScope.params
  );
  const sessionIds = sessionRows.map((row) => row.session_id);
  const { locCost, items } = await getSharedAgentSessionsWithLocCostByIds(
    request.sessionSource,
    sessionIds
  );
  return {
    hash,
    invocations: toCount(aggregate?.invocations),
    sessions: toCount(aggregate?.session_count),
    locPerDollar: locPerDollarForKind(kind, sessionIds, locCost),
    truncated: false,
    ...EMPTY_COHORT_DELIVERY_METRICS,
    ...localVersionSpend(sessionIds, items, locCost),
  };
}

async function readAttribution(
  prisma: AgentComponentsReadPrisma,
  kind: string,
  usageKeyIn: { clause: string; params: string[] }
): Promise<AgentComponentUsageAttribution> {
  if (kind === AgentComponentKind.Plugin) {
    return {
      unversioned: { invocations: null, sessions: null },
      versioned: { invocations: null, sessions: null },
      truncated: false,
    };
  }
  const rows = await prisma.client.$queryRawUnsafe<PartitionRow[]>(
    `SELECT CASE WHEN component_version_hash IS NULL THEN 0 ELSE 1 END AS has_version,
            COALESCE(SUM(invocations), 0) AS invocations,
            COUNT(DISTINCT session_id) AS session_count
       FROM agent_component_session_usage
      WHERE component_kind = ?
        AND ${usageKeyIn.clause}
      GROUP BY has_version`,
    kind,
    ...usageKeyIn.params
  );
  const slice = (wanted: number) => {
    const row = rows.find((r) => toCount(r.has_version) === wanted);
    return {
      invocations: toCount(row?.invocations),
      sessions: toCount(row?.session_count),
    };
  };
  return {
    unversioned: slice(0),
    versioned: slice(1),
    truncated: false,
  };
}
