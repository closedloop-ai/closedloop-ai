import type {
  SharedAgentSessionsListRequest,
  SharedAgentSessionsQuery,
} from "../../shared/shared-agent-sessions-contract.js";
import type {
  AgentSessionCountFilters,
  AgentSessionUsageAggregateFilters,
} from "../agent-sync/agent-session-read-model.js";
import { hasNoLocalFacetFilters } from "./session-read-fast-paths.js";
import type { SanitizedQuery } from "./shared-agent-sessions-query.js";

export function canAnswerWithCount(
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery
): boolean {
  return (
    query.countOnly &&
    !Object.hasOwn(request, "ids") &&
    query.search === null &&
    query.repositories.length === 0 &&
    hasNoLocalFacetFilters(query)
  );
}

export function buildCountFilters(
  query: SanitizedQuery
): AgentSessionCountFilters {
  return {
    ...buildAggregateFilters(query),
    ...(query.completedAfter
      ? { completedAfter: query.completedAfter.toISOString() }
      : {}),
  };
}

export function buildAggregateFilters(
  query: SanitizedQuery
): AgentSessionUsageAggregateFilters {
  return {
    ...(query.quality === "all" ? {} : { quality: query.quality }),
    ...(query.componentSessionIds === undefined
      ? {}
      : { componentSessionIds: query.componentSessionIds }),
    ...(query.harness ? { harness: query.harness } : {}),
    ...(query.harnesses.length > 0 ? { harnesses: query.harnesses } : {}),
    ...(query.models.length > 0 ? { models: query.models } : {}),
    ...(query.repositories.length > 0
      ? { repositories: query.repositories }
      : {}),
    ...(query.statuses.length > 0 ? { statuses: query.statuses } : {}),
    ...(query.statuses.length === 0 && query.status
      ? { status: query.status }
      : {}),
    ...(query.userIds.length > 0 ? { userIds: query.userIds } : {}),
    ...(query.userIds.length === 0 && query.userId
      ? { userId: query.userId }
      : {}),
    ...(query.startDate ? { startDate: query.startDate } : {}),
    ...(query.endDate ? { endDate: query.endDate } : {}),
    dateWindowField: query.dateWindowField,
  };
}

export function canUseAggregateSessionFilters(
  request: SharedAgentSessionsQuery,
  query: SanitizedQuery
): boolean {
  return (
    !Object.hasOwn(request, "ids") &&
    query.search === null &&
    query.completedAfter === null &&
    hasNoLocalFacetFilters({ ...query, harnesses: [], models: [] })
  );
}

export function needsVersionedCompactFilters(query: SanitizedQuery): boolean {
  return (
    query.quality !== "all" ||
    query.repositories.length > 0 ||
    query.harnesses.length > 0 ||
    query.models.length > 0
  );
}
