import { priorityRankOrNull } from "@repo/api/src/types/assigned-tree-sort";
import {
  LIST_PAGE_CAPABILITY,
  type ListPageGroups,
} from "@repo/api/src/types/list-page-contract";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { listGroupHeaders } from "@repo/api/src/utils/list-group-headers";
import type { SharedAgentSessionsListRequest } from "../../shared/shared-agent-sessions-contract.js";
import type { LocalSessionGroupCell } from "../agent-sync/agent-session-read-model.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import type { LocalSessionGroupField } from "./session-list-group-key.js";
import { compareNullsLast, ownerSortKey } from "./session-working-set-sort.js";
import { countLocalSessionGroups } from "./shared-agent-sessions-group-counts.js";

export type LocalSessionGrouping = {
  groupBy: LocalSessionGroupField;
  secondaryGroupBy?: LocalSessionGroupField;
};

export async function getSharedAgentSessionsListGroups(
  source: AgentSessionSyncSource | null | undefined,
  request: SharedAgentSessionsListRequest,
  grouping: LocalSessionGrouping,
  limit: number
): Promise<ListPageGroups> {
  const now = new Date();
  if (!source) {
    return { groups: [], total: 0, pageInfo: pageInfo(limit, now) };
  }
  const input = { request, grouping };
  const cells = source.countSessionListGroups
    ? await source.countSessionListGroups(input)
    : await countLocalSessionGroups(source, input);
  return {
    groups: listGroupHeaders(
      headerRows(cells, grouping),
      grouping.secondaryGroupBy !== undefined
    ),
    total: cells.reduce((total, cell) => total + cell.count, 0),
    pageInfo: pageInfo(limit, now),
  };
}

function headerRows(
  cells: readonly LocalSessionGroupCell[],
  grouping: LocalSessionGrouping
): LocalSessionGroupCell[] {
  const comparePrimary = groupKeyComparator(grouping.groupBy);
  const compareSecondary =
    grouping.secondaryGroupBy === undefined
      ? comparePrimary
      : groupKeyComparator(grouping.secondaryGroupBy);
  return [...cells].sort(
    (a, b) =>
      comparePrimary(a.key, b.key) || compareSecondary(a.subkey, b.subkey)
  );
}

function groupKeyComparator(
  field: LocalSessionGroupField
): (a: string | null, b: string | null) => number {
  const rank = GROUP_KEY_RANK[field];
  return (a, b) => {
    if (a === null || b === null) {
      return compareNullsLast(a, b, "asc");
    }
    return (
      compareNullsLast(rank(a), rank(b), "asc") ||
      compareListQueryText(a, b, ListQueryTextOrdering.CodeUnit)
    );
  };
}

const GROUP_KEY_RANK = {
  [SessionListField.Status]: () => null,
  [SessionListField.User]: (key) => ownerSortKey(key),
  [SessionListField.Harness]: (key) => key,
  [SessionListField.Model]: (key) => key,
  [SessionListField.Priority]: (key) => priorityRankOrNull(key),
} as const satisfies Record<
  LocalSessionGroupField,
  (key: string) => string | number | null
>;

function pageInfo(limit: number, now: Date): ListPageGroups["pageInfo"] {
  return {
    capability: LIST_PAGE_CAPABILITY,
    limit,
    now: now.toISOString(),
  };
}
