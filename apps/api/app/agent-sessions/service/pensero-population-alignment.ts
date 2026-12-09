import "server-only";

import type { AgentSessionUsageQuery } from "../validators";

const SESSIONS_PENSERO_POPULATION_NARROWING: Record<
  keyof AgentSessionUsageQuery,
  boolean
> = {
  startDate: false,
  endDate: false,
  comparison: false,
  attribution: false,
  search: false,
  viewerScope: false,
  completedAfter: true,
  componentSlug: true,
  harness: true,
  status: true,
  statuses: true,
  userId: true,
  userIds: true,
  repositories: true,
  harnesses: true,
  models: true,
  autonomyTiers: true,
  costBuckets: true,
  changePresence: true,
  prAssociation: true,
  priorities: true,
  quality: true,
  teamId: true,
  projectId: true,
  projectIds: true,
};

export function penseroSessionPopulationIsWhole(
  query: AgentSessionUsageQuery
): boolean {
  for (const [name, narrows] of Object.entries(
    SESSIONS_PENSERO_POPULATION_NARROWING
  )) {
    if (!narrows) {
      continue;
    }
    const value = (query as Record<string, unknown>)[name];
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value) && value.length === 0) {
      continue;
    }
    return false;
  }
  return true;
}
