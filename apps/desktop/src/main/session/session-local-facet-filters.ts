import {
  isExhaustiveCostFilter,
  matchesChangePresence,
  matchesPrAssociation,
  sessionHasChanges,
} from "@repo/api/src/agent-session-filters";
import { matchesAutonomyTier } from "@repo/api/src/session-autonomy-tiers";
import { matchesPriorityFilter } from "@repo/api/src/types/priority-filter";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import { matchesLocalCostBucketFilter } from "./local-cost-bucket-filter.js";
import { localSessionHasPr } from "./local-session-pull-requests.js";
import {
  localSubstantiveCounts,
  sumTokenUsage,
} from "./session-usage-totals.js";
import type { SanitizedQuery } from "./shared-agent-sessions-query.js";

export function matchesLocalFacetFilters(
  session: SyncedAgentSession,
  query: SanitizedQuery
): boolean {
  return (
    matchesLocalValueFacets(session, query) &&
    matchesLocalEvidenceFacets(session, query) &&
    matchesPriorityFilter(session.priority, query.priorities)
  );
}

export function matchesLocalSessionSearch(
  session: SyncedAgentSession,
  search: string
): boolean {
  const needle = search.toLowerCase();
  const fields = [
    session.name,
    session.externalSessionId,
    session.harness,
    session.cwd,
    session.branch,
    session.attribution?.repositoryFullName,
  ];
  return fields.some((value) => value?.toLowerCase().includes(needle));
}

function matchesLocalValueFacets(
  session: SyncedAgentSession,
  query: SanitizedQuery
): boolean {
  if (
    query.harnesses.length > 0 &&
    !query.harnesses.includes(session.harness ?? "unknown")
  ) {
    return false;
  }
  if (
    query.models.length > 0 &&
    !query.models.includes(session.model ?? "unknown")
  ) {
    return false;
  }
  if (
    query.autonomyTiers.length > 0 &&
    !query.autonomyTiers.some((tier) =>
      matchesAutonomyTier(session.autonomy ?? null, tier)
    )
  ) {
    return false;
  }
  return !(
    query.costBuckets.length > 0 &&
    !isExhaustiveCostFilter(query.costBuckets) &&
    !matchesLocalCostBucketFilter(
      sumTokenUsage(session).estimatedCost,
      session.billingMode ?? null,
      localSubstantiveCounts(session),
      query.costBuckets
    )
  );
}

function matchesLocalEvidenceFacets(
  session: SyncedAgentSession,
  query: SanitizedQuery
): boolean {
  if (query.changePresence.length > 0) {
    const hasChanges = localSessionHasChanges(session);
    if (
      !query.changePresence.some((option) =>
        matchesChangePresence(hasChanges, option)
      )
    ) {
      return false;
    }
  }
  if (query.prAssociation.length > 0) {
    const hasPr = localSessionHasPr(session);
    if (
      !query.prAssociation.some((option) => matchesPrAssociation(hasPr, option))
    ) {
      return false;
    }
  }
  return true;
}

function localSessionHasChanges(session: SyncedAgentSession): boolean {
  return (
    sessionHasChanges(session) ||
    sessionHasChanges(session.gitDiffStats ?? {}) ||
    sessionHasChanges(session.branchDiffStats ?? {})
  );
}
