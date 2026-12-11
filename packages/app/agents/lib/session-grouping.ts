import { foldToDisplayedSessionStatus } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { groupRowEntries } from "@repo/app/shared/lib/table-grouping";
import { TableGroupOrder } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  comparePriorityByRank,
  priorityLabel,
} from "@repo/design-system/lib/priority-order";
import { PRIORITY_COLUMN_LABEL } from "../../shared/lib/priority-constants";
import { resolveHarnessLabel } from "./harness-labels";
import { sessionRowOwner } from "./session-owner";
import { SESSIONS_PRIORITY_COLUMN_ID } from "./sessions-table-columns";

export const SessionGroupBy = {
  None: "none",
  Status: "status",
  Harness: "harness",
  Owner: "owner",
  Priority: "priority",
} as const;
export type SessionGroupBy =
  (typeof SessionGroupBy)[keyof typeof SessionGroupBy];

export const SESSION_GROUP_UNATTRIBUTED_OWNER = "Unattributed";

export const SESSION_GROUP_UNSPECIFIED = "Unspecified";

export const SESSION_GROUP_COLUMN_ID: Record<
  SessionGroupBy,
  string | undefined
> = {
  [SessionGroupBy.None]: undefined,
  [SessionGroupBy.Status]: "status",
  [SessionGroupBy.Harness]: "harness",
  [SessionGroupBy.Owner]: "owner",
  [SessionGroupBy.Priority]: SESSIONS_PRIORITY_COLUMN_ID,
};

export const SESSION_GROUP_BY_LABELS: Record<SessionGroupBy, string> = {
  [SessionGroupBy.None]: "None",
  [SessionGroupBy.Status]: "Status",
  [SessionGroupBy.Harness]: "Harness",
  [SessionGroupBy.Owner]: "Owner",
  [SessionGroupBy.Priority]: PRIORITY_COLUMN_LABEL,
};

export function coerceSessionGroupBy(value: unknown): SessionGroupBy {
  const known = Object.values(SessionGroupBy).find(
    (dimension) => dimension === value
  );
  return known ?? SessionGroupBy.None;
}

export function buildSessionGroups(
  rows: readonly SessionTableRow[],
  groupBy: SessionGroupBy
): { key: string; label: string; items: SessionTableRow[] }[] | undefined {
  if (groupBy === SessionGroupBy.None) {
    return undefined;
  }
  const order =
    groupBy === SessionGroupBy.Priority
      ? TableGroupOrder.Ascending
      : TableGroupOrder.Custom;
  return groupRowEntries(
    rows,
    (row) => sessionGroupBand(row, groupBy),
    ({ key, label }, row) => ({ items: [row], key, label }),
    {
      order,
      compare: ([, left], [, right]) =>
        compareSessionPriorityBands(left.items[0], right.items[0]),
    }
  ).map(([, band]) => band);
}

export function compareSessionPriorityBands(
  left: SessionTableRow | undefined,
  right: SessionTableRow | undefined
): number {
  const leftOmitted = left?.priority === undefined;
  const rightOmitted = right?.priority === undefined;
  if (leftOmitted || rightOmitted) {
    return Number(leftOmitted) - Number(rightOmitted);
  }
  return comparePriorityByRank(left.priority, right.priority);
}

export function hideSessionGroupedColumn(
  visibleColumns: Set<string> | undefined,
  groupBy: SessionGroupBy
): Set<string> | undefined {
  const groupedColumnId = SESSION_GROUP_COLUMN_ID[groupBy];
  if (!(groupedColumnId && visibleColumns?.has(groupedColumnId))) {
    return visibleColumns;
  }
  const next = new Set(visibleColumns);
  next.delete(groupedColumnId);
  return next;
}

function sessionGroupBand(
  row: SessionTableRow,
  groupBy: SessionGroupBy
): { key: string; label: string } {
  if (groupBy === SessionGroupBy.Owner) {
    const owner = sessionRowOwner(row);
    const name = owner?.name?.trim();
    if (!name) {
      return {
        key: SESSION_GROUP_UNATTRIBUTED_OWNER,
        label: SESSION_GROUP_UNATTRIBUTED_OWNER,
      };
    }
    return { key: owner?.id ?? name, label: name };
  }
  if (groupBy === SessionGroupBy.Priority) {
    if (row.priority === undefined) {
      return {
        key: SESSION_GROUP_UNSPECIFIED,
        label: SESSION_GROUP_UNSPECIFIED,
      };
    }
    const label = priorityLabel(row.priority);
    return { key: row.priority ?? label, label };
  }
  if (groupBy === SessionGroupBy.Harness) {
    const harness = row.harness.trim();
    if (!harness) {
      return {
        key: SESSION_GROUP_UNSPECIFIED,
        label: SESSION_GROUP_UNSPECIFIED,
      };
    }
    const label = resolveHarnessLabel(harness);
    return { key: label, label };
  }
  const status = row.status.trim();
  if (!status) {
    return { key: SESSION_GROUP_UNSPECIFIED, label: SESSION_GROUP_UNSPECIFIED };
  }
  const normalized = foldToDisplayedSessionStatus(status);
  return { key: normalized, label: SESSION_STATUS_LABELS[normalized] };
}
