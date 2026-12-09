import type { FacetFilterParamMap } from "../../shared/lib/facet-filter-params";
import type { SessionFacetFilters } from "./session-filter-adapter";

export const SESSION_FACET_FILTER_PARAMS = {
  statuses: "status",
  userIds: "owner",
  repositories: "repo",
  harnesses: "harness",
  models: "model",
  autonomyTiers: "autonomy",
  costBuckets: "cost",
  changePresence: "changes",
  prAssociation: "pr",
  projectIds: "project",
} as const satisfies FacetFilterParamMap<SessionFacetFilters>;
