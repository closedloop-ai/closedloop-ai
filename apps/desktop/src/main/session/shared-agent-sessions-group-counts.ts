import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../../shared/session-date-window-contract.js";
import type {
  LocalSessionGroupCell,
  LocalSessionListGroupsRequest,
  SessionGroupValueCount,
  SessionListGroupCountRequest,
} from "../agent-sync/agent-session-read-model.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import {
  sessionGroupKey,
  sessionGroupKeyOfValue,
} from "./session-list-group-key.js";
import {
  canUseListCursorPage,
  listCursorSelectionFromQuery,
} from "./session-read-fast-paths.js";
import { resolveComponentSessionQuery } from "./shared-agent-sessions-component-scope.js";
import { sanitizeQuery } from "./shared-agent-sessions-query.js";
import {
  matchesListQuery,
  streamWorkingSessions,
} from "./shared-agent-sessions-working-set.js";

export async function countLocalSessionGroups(
  source: AgentSessionSyncSource,
  { request, grouping }: LocalSessionListGroupsRequest,
  countInSql?: (
    request: SessionListGroupCountRequest
  ) => Promise<SessionGroupValueCount[]>
): Promise<LocalSessionGroupCell[]> {
  const query = await resolveComponentSessionQuery(
    source,
    sanitizeQuery(request, SESSIONS_SURFACE_DATE_WINDOW_FIELD)
  );
  if (query.hasUnsupportedCloudFilter || query.scopeUnsatisfiable) {
    return [];
  }
  const { groupBy, secondaryGroupBy } = grouping;
  const cells = new Map<string, LocalSessionGroupCell>();
  const add = (key: string | null, subkey: string | null, count: number) => {
    const id = JSON.stringify([key, subkey]);
    const cell = cells.get(id);
    if (cell) {
      cell.count += count;
    } else {
      cells.set(id, { key, subkey, count });
    }
  };
  if (
    countInSql &&
    canUseListCursorPage(request, { ...query, sortBy: null, sortRules: [] })
  ) {
    const rows = await countInSql({
      ...listCursorSelectionFromQuery(query),
      ...grouping,
    });
    for (const row of rows) {
      add(
        sessionGroupKeyOfValue(groupBy, row.value),
        secondaryGroupBy === undefined
          ? null
          : sessionGroupKeyOfValue(secondaryGroupBy, row.subvalue),
        row.count
      );
    }
    return [...cells.values()];
  }
  await streamWorkingSessions(
    source,
    request,
    query,
    { matcher: matchesListQuery, narrowBeforeHydration: true },
    (matched) => {
      for (const session of matched) {
        add(
          sessionGroupKey(session, groupBy),
          secondaryGroupBy === undefined
            ? null
            : sessionGroupKey(session, secondaryGroupBy),
          1
        );
      }
    }
  );
  return [...cells.values()];
}
