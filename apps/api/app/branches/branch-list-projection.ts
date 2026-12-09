import type {
  BranchListResponse,
  BranchRow,
  BranchTagPermissions,
} from "@repo/api/src/types/branch";
import { BranchProjectionVersion } from "@repo/api/src/types/branch-projection";
import {
  collectDistinctSessionIds,
  evenSplitBranchCostByBranch,
} from "./branch-cost-attribution";
import {
  type BranchListEnrichmentDomain,
  BranchListEnrichmentRead,
  createBranchListEnrichmentDomain,
  runBranchListEnrichmentRead,
} from "./branch-list-enrichment";
import type { BranchListOperationQuery } from "./branch-list-query";
import { loadGlobalDivisorCandidates } from "./branch-read-service/canonical-metric-populations";
import { projectCanonicalCloudBranchRow } from "./branch-read-service/canonical-projection";
import { distinctSessionCostMap } from "./branch-read-service/distinct-session-usage";
import {
  type BranchListIdentityData,
  resolveBranchListIdentityData,
} from "./branch-read-service/identity-attribution";
import type { BranchArtifactRow } from "./branch-read-service/persisted-row-read";
import {
  type SessionUsage,
  sessionUsageDateWindow,
} from "./branch-read-service/session-usage-window";
import {
  getSessionBranchCounts,
  warnOnDivisorBelowInSetCount,
} from "./session-branch-divisor";

type BranchListProjectionClient = Parameters<
  typeof resolveBranchListIdentityData
>[0] &
  Parameters<typeof getSessionBranchCounts>[0];

export type ProjectedBranchList = {
  items: BranchRow[];
  sessionCostUsd?: BranchListResponse["sessionCostUsd"];
  lifetimeSessionCostUsd?: BranchListResponse["lifetimeSessionCostUsd"];
  sessionBranchCount?: BranchListResponse["sessionBranchCount"];
  usageByBranch: {
    windowed: Map<string, SessionUsage>;
    lifetime: Map<string, SessionUsage>;
  };
};

type BranchListSessionMetadata = Pick<
  ProjectedBranchList,
  "lifetimeSessionCostUsd" | "sessionBranchCount" | "sessionCostUsd"
>;

type ProjectBranchListRowsOptions = {
  includeAttributedCost?: boolean;

  preloadedIdentityData?: BranchListIdentityData;

  onIdentityData?: (data: BranchListIdentityData) => void;

  enrichment?: BranchListEnrichmentDomain;
};

export async function projectBranchListRows(
  db: BranchListProjectionClient,
  organizationId: string,
  rows: readonly BranchArtifactRow[],
  query: Pick<
    BranchListOperationQuery,
    "endDate" | "evaluationNow" | "startDate"
  >,
  tagPermissions?: BranchTagPermissions,
  options: ProjectBranchListRowsOptions = {}
): Promise<ProjectedBranchList> {
  const enrichment = options.enrichment ?? createBranchListEnrichmentDomain();
  const identityData = await resolveBranchListIdentityDataBestEffort(
    db,
    organizationId,
    rows,
    sessionUsageDateWindow(query),
    enrichment,
    options.preloadedIdentityData
  );
  if (!enrichment.unavailable.has(BranchListEnrichmentRead.Identity)) {
    options.onIdentityData?.(identityData);
  }
  const { windowed, lifetime, identityByBranch } = identityData;
  const windowedCost = optionalRecord(distinctSessionCostMap(windowed));
  const lifetimeCost = optionalRecord(distinctSessionCostMap(lifetime));
  const sessionIds = collectDistinctSessionIds(lifetime);
  const branchCounts =
    sessionIds.length > 0 && options.includeAttributedCost !== false
      ? await getSessionBranchCountsBestEffort(
          db,
          organizationId,
          sessionIds,
          enrichment
        )
      : new Map<string, number>();
  warnOnDivisorBelowInSetCount(branchCounts, windowed, { organizationId });
  const evenSplitCost = evenSplitBranchCostByBranch(windowed, branchCounts);
  return {
    items: rows.map((row) =>
      projectCanonicalCloudBranchRow(
        row,
        organizationId,
        tagPermissions,
        windowed.get(row.id),
        identityByBranch.get(row.id),

        options.includeAttributedCost === false
          ? undefined
          : attributedCostForRow(evenSplitCost, row.id, enrichment)
      )
    ),
    ...(windowedCost ? { sessionCostUsd: windowedCost } : {}),
    ...(lifetimeCost ? { lifetimeSessionCostUsd: lifetimeCost } : {}),
    ...(branchCounts.size > 0
      ? { sessionBranchCount: Object.fromEntries(branchCounts) }
      : {}),
    usageByBranch: { windowed, lifetime },
  };
}

export function sliceBranchListMetadata(
  projected: ProjectedBranchList,
  items: readonly BranchRow[]
): BranchListSessionMetadata {
  const sessionIds = new Set(items.flatMap((item) => item.sessionIds));
  return {
    ...optionalProjectedRecord("sessionCostUsd", projected, sessionIds),
    ...optionalProjectedRecord("lifetimeSessionCostUsd", projected, sessionIds),
    ...optionalProjectedRecord("sessionBranchCount", projected, sessionIds),
  };
}

function optionalRecord(
  values: Readonly<Record<string, number>>
): Readonly<Record<string, number>> | undefined {
  return Object.keys(values).length > 0 ? values : undefined;
}

function optionalProjectedRecord<
  Key extends
    | "sessionCostUsd"
    | "lifetimeSessionCostUsd"
    | "sessionBranchCount",
>(
  key: Key,
  projected: ProjectedBranchList,
  sessionIds: ReadonlySet<string>
): Pick<ProjectedBranchList, Key> | Record<never, never> {
  const source = projected[key];
  if (!source) {
    return {};
  }
  const selected = Object.fromEntries(
    [...sessionIds].flatMap((sessionId) => {
      const value = source[sessionId];
      return value === undefined ? [] : [[sessionId, value] as const];
    })
  );
  return Object.keys(selected).length > 0
    ? ({ [key]: selected } as Pick<ProjectedBranchList, Key>)
    : {};
}

export async function attachBranchListPageCostMetadata(
  db: BranchListProjectionClient,
  organizationId: string,
  projected: ProjectedBranchList,
  items: readonly BranchRow[],
  enrichment: BranchListEnrichmentDomain = createBranchListEnrichmentDomain()
): Promise<{
  items: BranchRow[];
  sessionBranchCount?: BranchListResponse["sessionBranchCount"];
}> {
  const pageBranchIds = new Set(items.map((item) => item.id));
  const pageWindowed = filterUsageByBranch(
    projected.usageByBranch.windowed,
    pageBranchIds
  );
  const pageLifetime = filterUsageByBranch(
    projected.usageByBranch.lifetime,
    pageBranchIds
  );
  const sessionIds = collectDistinctSessionIds(pageLifetime);
  const branchCounts =
    sessionIds.length > 0
      ? await getSessionBranchCountsBestEffort(
          db,
          organizationId,
          sessionIds,
          enrichment
        )
      : new Map<string, number>();
  warnOnDivisorBelowInSetCount(branchCounts, pageWindowed, { organizationId });
  const evenSplitCostByBranch = evenSplitBranchCostByBranch(
    pageWindowed,
    branchCounts
  );
  return {
    items: items.map((item) =>
      attachAttributedCost(
        item,
        attributedCostForRow(evenSplitCostByBranch, item.id, enrichment)
      )
    ),
    ...(branchCounts.size > 0
      ? { sessionBranchCount: Object.fromEntries(branchCounts) }
      : {}),
  };
}

function filterUsageByBranch(
  usageByBranch: ReadonlyMap<string, SessionUsage>,
  branchIds: ReadonlySet<string>
): Map<string, SessionUsage> {
  const filtered = new Map<string, SessionUsage>();
  for (const branchId of branchIds) {
    const usage = usageByBranch.get(branchId);
    if (usage) {
      filtered.set(branchId, usage);
    }
  }
  return filtered;
}

function attachAttributedCost(
  item: BranchRow,
  attributedCostUsd: number | null | undefined
): BranchRow {
  if (attributedCostUsd === undefined) {
    return item;
  }
  const projection =
    item.canonicalProjection?.version === BranchProjectionVersion.V1
      ? {
          ...item.canonicalProjection,
          list: {
            ...item.canonicalProjection.list,
            cost: {
              ...item.canonicalProjection.list.cost,
              attributedUsd: attributedCostUsd,
            },
          },
        }
      : item.canonicalProjection;
  return {
    ...item,
    attributedCostUsd,
    ...(projection ? { canonicalProjection: projection } : {}),
  };
}

export function resolveBranchListIdentityDataBestEffort(
  db: Parameters<typeof resolveBranchListIdentityData>[0],
  organizationId: string,
  rows: Parameters<typeof resolveBranchListIdentityData>[2],
  dateWindow: Parameters<typeof resolveBranchListIdentityData>[3],
  enrichment: BranchListEnrichmentDomain,
  preloaded?: BranchListIdentityData
): Promise<Awaited<ReturnType<typeof resolveBranchListIdentityData>>> {
  return runBranchListEnrichmentRead({
    read: BranchListEnrichmentRead.Identity,
    domain: enrichment,
    context: { organizationId, rowCount: rows.length },
    load: () =>
      resolveBranchListIdentityData(
        db,
        organizationId,
        rows,
        dateWindow,
        preloaded
      ),
    unavailable: () => ({
      windowed: new Map(),
      lifetime: new Map(),
      identityByBranch: new Map(),
    }),
  });
}

function getSessionBranchCountsBestEffort(
  db: BranchListProjectionClient,
  organizationId: string,
  sessionIds: string[],
  enrichment: BranchListEnrichmentDomain,
  eligibleBranchIds?: readonly string[]
): Promise<Map<string, number>> {
  return runBranchListEnrichmentRead({
    read: BranchListEnrichmentRead.SessionBranchDivisor,
    domain: enrichment,
    context: { organizationId, sessionCount: sessionIds.length },
    load: () =>
      getSessionBranchCounts(db, organizationId, sessionIds, eligibleBranchIds),
    unavailable: () => new Map(),
  });
}

/**
 * The legacy (non-`pageMode=server`) arm's divisor PAIR, in the shared
 * best-effort domain (#7312 review, whitlockk: "cover the no-pageMode path too").
 *
 * Both reads are optional analytics — the global authority snapshot and the
 * divisor built from it — and either one rejecting used to take the whole list
 * with it. That arm is live exposure, not dead surface: `pageData` calls the
 * complete-list adapter directly, and `getBranchListWithServerFallback` falls
 * back to it precisely WHEN a server-page query is rejected.
 */
export async function resolveGlobalSessionBranchCountsBestEffort(params: {
  db: BranchListProjectionClient &
    Parameters<typeof loadGlobalDivisorCandidates>[0];
  organizationId: string;
  sessionIds: string[];
  globalQuery: Parameters<typeof loadGlobalDivisorCandidates>[2];
  memo: Parameters<typeof loadGlobalDivisorCandidates>[3];
  enrichment: BranchListEnrichmentDomain;
}): Promise<Map<string, number>> {
  if (params.sessionIds.length === 0) {
    return new Map();
  }
  const candidateIds = await runBranchListEnrichmentRead({
    read: BranchListEnrichmentRead.GlobalDivisorCandidates,
    domain: params.enrichment,
    context: {
      organizationId: params.organizationId,
      sessionCount: params.sessionIds.length,
    },
    load: () =>
      loadGlobalDivisorCandidates(
        params.db,
        params.organizationId,
        params.globalQuery,
        params.memo
      ),
    unavailable: () => null,
  });
  if (!candidateIds) {
    return new Map();
  }
  return getSessionBranchCountsBestEffort(
    params.db,
    params.organizationId,
    params.sessionIds,
    params.enrichment,
    candidateIds
  );
}

export function attributedCostForRow(
  evenSplitCost: ReadonlyMap<string, number | null>,
  branchId: string,
  enrichment: BranchListEnrichmentDomain
): number | null | undefined {
  if (enrichment.unavailable.size > 0) {
    return undefined;
  }
  return evenSplitCost.get(branchId) ?? null;
}
