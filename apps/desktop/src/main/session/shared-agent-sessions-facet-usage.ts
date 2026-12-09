import type {
  SharedAgentSessionsListRequest,
  SharedAgentSessionUsageSummary,
} from "../../shared/shared-agent-sessions-contract.js";

export const SessionFacetDimension = {
  Owner: "owner",
  Harness: "harness",
  Model: "model",
  Repository: "repository",
} as const;
export type SessionFacetDimension =
  (typeof SessionFacetDimension)[keyof typeof SessionFacetDimension];

export type UsageReader = (
  request: SharedAgentSessionsListRequest
) => Promise<SharedAgentSessionUsageSummary>;

export function isFacetDimensionFiltered(
  request: SharedAgentSessionsListRequest,
  dimension: SessionFacetDimension
): boolean {
  if (dimension === SessionFacetDimension.Owner) {
    return (request.userIds?.length ?? 0) > 0;
  }
  if (dimension === SessionFacetDimension.Harness) {
    return (request.harnesses?.length ?? 0) > 0 || request.harness != null;
  }
  if (dimension === SessionFacetDimension.Model) {
    return (request.models?.length ?? 0) > 0;
  }
  return (request.repositories?.length ?? 0) > 0;
}

export function omitFacetDimension(
  request: SharedAgentSessionsListRequest,
  dimension: SessionFacetDimension
): SharedAgentSessionsListRequest {
  if (dimension === SessionFacetDimension.Owner) {
    return { ...request, userIds: undefined };
  }
  if (dimension === SessionFacetDimension.Harness) {
    return { ...request, harness: undefined, harnesses: undefined };
  }
  if (dimension === SessionFacetDimension.Model) {
    return { ...request, models: undefined };
  }
  return { ...request, repositories: undefined };
}

export async function applyFacetScopedCounts(
  usage: SharedAgentSessionUsageSummary,
  request: SharedAgentSessionsListRequest,
  readUsage: UsageReader
): Promise<SharedAgentSessionUsageSummary> {
  const filtered = FACET_DIMENSIONS.filter((dimension) =>
    isFacetDimensionFiltered(request, dimension)
  );
  if (filtered.length === 0) {
    return usage;
  }
  const relaxed = await Promise.all(
    filtered.map(async (dimension) => {
      const summary = await readUsage(omitFacetDimension(request, dimension));
      return [dimension, summary] as const;
    })
  );
  const next = { ...usage };
  for (const [dimension, summary] of relaxed) {
    if (dimension === SessionFacetDimension.Owner) {
      next.byUser = summary.byUser;
    } else if (dimension === SessionFacetDimension.Harness) {
      next.byHarness = summary.byHarness;
    } else if (dimension === SessionFacetDimension.Model) {
      next.modelFilterOptions = summary.modelFilterOptions;
    } else {
      next.byRepository = summary.byRepository;
    }
  }
  return next;
}

const FACET_DIMENSIONS = [
  SessionFacetDimension.Owner,
  SessionFacetDimension.Harness,
  SessionFacetDimension.Model,
  SessionFacetDimension.Repository,
] as const;
