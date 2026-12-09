import {
  DEFAULT_SESSION_QUALITY,
  type SessionQuality,
} from "@repo/api/src/agent-session-filters";
import type { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import type {
  AgentSessionQueryFilters,
  AgentSessionUsageQueryFilters,
} from "../data-source/agent-sessions-data-source";

export function buildSessionSummaryUsageFilters(input: {
  startDate?: string;
  endDate?: string;
  userId?: string;
  quality?: SessionQuality;
  statuses?: string[];
  userIds?: string[];
  repositories?: string[];
  harnesses?: string[];
  models?: string[];
  autonomyTiers?: string[];
  costBuckets?: string[];
  changePresence?: string[];
  prAssociation?: string[];
  projectIds?: string[];
  search?: string;
  comparison?: AgentSessionComparisonMode;
}): AgentSessionUsageQueryFilters {
  const filters: AgentSessionUsageQueryFilters = {};
  if (input.comparison !== undefined) {
    filters.comparison = input.comparison;
  }
  if (input.startDate !== undefined) {
    filters.startDate = input.startDate;
  }
  if (input.endDate !== undefined) {
    filters.endDate = input.endDate;
  }
  if (input.userId !== undefined) {
    filters.userId = input.userId;
  }
  if (input.search !== undefined) {
    filters.search = input.search;
  }
  assignFacet(filters, "statuses", input.statuses);
  assignFacet(filters, "userIds", input.userIds);
  assignFacet(filters, "repositories", input.repositories);
  assignFacet(filters, "harnesses", input.harnesses);
  assignFacet(filters, "models", input.models);
  assignFacet(filters, "autonomyTiers", input.autonomyTiers);
  assignFacet(filters, "costBuckets", input.costBuckets);
  assignFacet(filters, "changePresence", input.changePresence);
  assignFacet(filters, "prAssociation", input.prAssociation);
  assignFacet(filters, "projectIds", input.projectIds);
  if (
    input.quality !== undefined &&
    input.quality !== DEFAULT_SESSION_QUALITY
  ) {
    filters.quality = input.quality;
  }
  return filters;
}

function assignFacet(
  target: AgentSessionQueryFilters,
  key:
    | "statuses"
    | "userIds"
    | "repositories"
    | "harnesses"
    | "models"
    | "autonomyTiers"
    | "costBuckets"
    | "changePresence"
    | "prAssociation"
    | "projectIds",
  value: string[] | undefined
): void {
  if (value !== undefined && value.length > 0) {
    target[key] = value;
  }
}
