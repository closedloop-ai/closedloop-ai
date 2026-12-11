import "server-only";

import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { decodeComponentHashKey } from "@repo/api/src/types/agent-component-analytics";
import type {
  AgentComponentUsageAttribution,
  AgentComponentVersionUsage,
  AgentComponentVersionUsageResponse,
} from "@repo/api/src/types/agent-component-version-usage";
import {
  type CohortDeliveryMetrics,
  EMPTY_COHORT_DELIVERY_METRICS,
} from "@repo/api/src/types/analytics";
import {
  EMPTY_VERSION_SPEND,
  foldVersionSpend,
  type VersionSpend,
  type VersionSpendMember,
} from "@repo/api/src/utils/version-spend";
import { withDb } from "@repo/database";
import { computeCohortPerformance } from "../cohort-performance";
import {
  resolveDetailIdentityScope,
  type UsageContentScope,
} from "../content-hash-identity";
import {
  loadSessionLocCost,
  locPerDollarForKind,
  type SessionLocCost,
} from "../loc-per-dollar";
import { foldOrphanUsageIntoTotals } from "./detail-invocation-counts";
import {
  aggregateDetailUsage,
  type DetailUsageLanes,
  loadDetailUsageGroups,
} from "./detail-usage-identity";
import { resolveComponentIdentity } from "./version-usage-identity";

function carriesNoVersion(row: {
  componentVersionHash: string | null;
  definitionHash?: string | null;
  definitionVersionId?: string | null;
}): boolean {
  return (
    row.componentVersionHash == null &&
    row.definitionHash == null &&
    row.definitionVersionId == null
  );
}

function foldLanes(lanes: DetailUsageLanes): {
  invocations: number;
  sessions: number;
  sessionIds: Set<string>;
} {
  const { totalInvocations: linked, sessionIdSet } = aggregateDetailUsage(
    lanes.usageGroups
  );
  const folded = foldOrphanUsageIntoTotals(
    linked,
    sessionIdSet,
    lanes.orphanUsages,
    lanes.orphanTotals
  );
  return {
    invocations: folded.totalInvocations,
    sessions: folded.totalSessionIds.size,
    sessionIds: sessionIdSet,
  };
}

function foldAttribution(
  familyLanes: DetailUsageLanes,
  kind: string
): AgentComponentUsageAttribution {
  if (kind === AgentComponentKind.Plugin) {
    return {
      unversioned: { invocations: null, sessions: null },
      versioned: { invocations: null, sessions: null },
      truncated: false,
    };
  }
  let unversionedInvocations = 0;
  let versionedInvocations = 0;
  const unversionedSessions = new Set<string>();
  const versionedSessions = new Set<string>();
  const add = (
    row: { componentVersionHash: string | null },
    sessionId: string,
    invocations: number,
    rest: {
      definitionHash?: string | null;
      definitionVersionId?: string | null;
    }
  ) => {
    if (
      carriesNoVersion({
        ...rest,
        componentVersionHash: row.componentVersionHash,
      })
    ) {
      unversionedInvocations += invocations;
      unversionedSessions.add(sessionId);
      return;
    }
    versionedInvocations += invocations;
    versionedSessions.add(sessionId);
  };
  for (const group of familyLanes.usageGroups) {
    add(group, group.agentSessionId, group._sum.invocationCount ?? 0, {
      definitionHash: group.definitionHash,
    });
  }
  for (const usage of familyLanes.orphanUsages) {
    add(usage, usage.agentSessionId, usage.invocationCount, {
      definitionVersionId: usage.definitionVersionId,
    });
  }
  return {
    unversioned: {
      invocations: unversionedInvocations,
      sessions: unversionedSessions.size,
    },
    versioned: {
      invocations: versionedInvocations,
      sessions: versionedSessions.size,
    },
    truncated: familyLanes.orphanTruncated,
  };
}

function notComputedEntry(
  hash: string,
  definitionHash: string | undefined
): AgentComponentVersionUsage {
  return {
    hash,
    ...(definitionHash ? { definitionHash } : {}),
    invocations: null,
    sessions: null,
    locPerDollar: null,
    truncated: false,
    ...EMPTY_COHORT_DELIVERY_METRICS,
    ...EMPTY_VERSION_SPEND,
  };
}

function versionSpend(
  sessionIds: ReadonlySet<string>,
  locCostBySession: Map<string, SessionLocCost>
): VersionSpend {
  const members: VersionSpendMember[] = [];
  for (const sessionId of sessionIds) {
    const entry = locCostBySession.get(sessionId);
    members.push({
      tokens: entry ? entry.tokens : null,
      costUsd: entry?.costMeasured ? entry.cost : null,
    });
  }
  return foldVersionSpend(members);
}

export function loadVersionUsageForOrg(
  organizationId: string,
  slug: string,
  requestedHashes: readonly string[]
): Promise<AgentComponentVersionUsageResponse | null> {
  return withDb(async (db) => {
    const decoded = decodeComponentHashKey(slug);
    if (!decoded) {
      return null;
    }
    const { kind, fingerprint, key: legacyKey } = decoded;
    const scope = await resolveDetailIdentityScope(
      db,
      organizationId,
      kind,
      fingerprint,
      legacyKey
    );
    const identity = await resolveComponentIdentity(
      db,
      organizationId,
      kind,
      scope
    );
    if (!identity) {
      return null;
    }

    const familyLanes = await loadDetailUsageGroups({
      organizationId,
      identity: identity.usageIdentity,
      liveInventoryWhere: identity.liveInventoryWhere,
      contentScope: null,
    });

    const entries: AgentComponentVersionUsage[] = [];
    for (const hash of requestedHashes) {
      entries.push(
        await loadOneVersionEntry(db, {
          organizationId,
          kind,
          hash,
          definitionHash: identity.definitionHashByContentHash.get(hash),
          known: identity.knownContentHashes.has(hash),
          identity,
        })
      );
    }

    return { entries, attribution: foldAttribution(familyLanes, kind) };
  });
}

type VersionEntryRequest = {
  organizationId: string;
  kind: string;
  hash: string;
  definitionHash: string | undefined;
  known: boolean;
  identity: Awaited<ReturnType<typeof resolveComponentIdentity>>;
};

async function loadOneVersionEntry(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  request: VersionEntryRequest
): Promise<AgentComponentVersionUsage> {
  const { hash, definitionHash, identity } = request;
  if (!identity) {
    return notComputedEntry(hash, definitionHash);
  }
  if (!request.known || request.kind === AgentComponentKind.Plugin) {
    return notComputedEntry(hash, definitionHash);
  }
  const usageScopeHash = identity.usageScopeHashByContentHash.get(hash);
  const contentScope: UsageContentScope = {
    fingerprint: definitionHash ?? usageScopeHash ?? hash,
    contentHashes: usageScopeHash ? [hash, usageScopeHash] : [hash],
  };
  const lanes = await loadDetailUsageGroups({
    organizationId: request.organizationId,
    identity: identity.usageIdentity,
    liveInventoryWhere: identity.liveInventoryWhere,
    contentScope,
  });
  const { invocations, sessions, sessionIds } = foldLanes(lanes);
  const sessionIdList = [...sessionIds];
  const [locCostBySession, cohortMetrics] = await Promise.all([
    loadSessionLocCost(db, request.organizationId, sessionIdList),
    computeCohortPerformance(db, request.organizationId, sessionIdList, {
      cohortSampled: lanes.orphanTruncated,
    }),
  ]);
  return {
    hash,
    ...(definitionHash ? { definitionHash } : {}),
    invocations,
    sessions,
    locPerDollar: locPerDollarForKind(
      request.kind,
      sessionIds,
      locCostBySession
    ),
    truncated: lanes.orphanTruncated && lanes.orphanTotals === null,
    ...(cohortMetrics satisfies CohortDeliveryMetrics),
    ...versionSpend(sessionIds, locCostBySession),
  };
}
