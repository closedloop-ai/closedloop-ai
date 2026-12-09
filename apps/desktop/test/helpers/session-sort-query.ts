import type { SanitizedQuery } from "../../src/main/session/shared-agent-sessions-query.js";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../../src/shared/session-date-window-contract.js";

export function sessionSortQuery(
  sortBy: string,
  sortDir: "asc" | "desc"
): SanitizedQuery {
  return {
    startDate: null,
    endDate: null,
    dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
    completedAfter: null,
    harness: null,
    status: null,
    statuses: [],
    userId: null,
    userIds: [],
    repositories: [],
    harnesses: [],
    models: [],
    autonomyTiers: [],
    costBuckets: [],
    changePresence: [],
    prAssociation: [],
    priorities: [],
    quality: "all",
    search: null,
    countOnly: false,
    limit: 50,
    offset: 0,
    sortBy,
    sortDir,
    sortRules: [{ column: sortBy, dir: sortDir }],
    hasUnsupportedCloudFilter: false,
    scopeUnsatisfiable: false,
    group: null,
  };
}
