"use client";

import type {
  AgentSessionListItem,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import { SessionsTable } from "@repo/app/agents/components/sessions/session-detail-table";
import { useCoarseNow } from "@repo/app/shared/hooks/use-coarse-now";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import {
  CountCell,
  isCountCellEmpty,
} from "@repo/design-system/components/ui/count-cell";
import type { GridTableMode } from "@repo/design-system/components/ui/grid-table";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { Link } from "@repo/navigation/link";
import { MessageSquareIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useMemo } from "react";
import {
  hideSessionGroupedColumn,
  SessionGroupBy,
} from "../../lib/session-grouping";
import {
  isSyncStateFoldActive,
  toSessionTableRowWithSyncFold,
} from "../../lib/session-status-fold";
import { renderSessionPriorityCell } from "./session-priority-cell";
import { renderSessionTagsCell } from "./session-tags-cell";
import { useSessionLinkedEntitySeams } from "./use-session-linked-entity-seams";

export type SyncedSessionsTableProps = {
  items: AgentSessionListItem[];
  emptyState?: ReactNode;
  getSessionHref: (item: AgentSessionListItem) => string;
  extraColumnLabel?: string;
  renderExtraColumn?: (item: AgentSessionListItem) => ReactNode;
  visibleColumns?: Set<string>;
  sortBy?: string | null;
  sortDir?: SortDirection;
  onSort?: (column: string, direction: SortDirection) => void;
  columnOrder?: readonly string[];
  onColumnOrderChange?: (nextOrder: string[]) => void;
  hostScroll?: boolean;
  groupBy?: SessionGroupBy;
  mode?: GridTableMode;
  showLinkedEntityColumns?: boolean;
  showTagsColumn?: boolean;
  showPriorityColumn?: boolean;
  getIssueHref?: (artifact: SessionLinkedArtifact) => string | null;
};

export function SyncedSessionsTable({
  items,
  emptyState,
  getSessionHref,
  extraColumnLabel,
  renderExtraColumn,
  visibleColumns,
  sortBy,
  sortDir,
  onSort,
  columnOrder,
  onColumnOrderChange,
  hostScroll,
  groupBy = SessionGroupBy.None,
  mode,
  showLinkedEntityColumns = false,
  showTagsColumn = false,
  showPriorityColumn = false,
  getIssueHref,
}: SyncedSessionsTableProps) {
  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items]
  );
  const foldActive = isSyncStateFoldActive(
    hideSessionGroupedColumn(visibleColumns, groupBy)
  );
  const now = useCoarseNow(SESSION_DURATION_TICK_MS);

  const rows = useMemo(
    () =>
      items.map((item) =>
        toSessionTableRowWithSyncFold(item, foldActive, {
          now,
        })
      ),
    [items, foldActive, now]
  );

  const { renderIssues, renderProjects } = useSessionLinkedEntitySeams({
    getIssueHref,
    itemById,
    rows,
    showLinkedEntityColumns,
  });

  if (rows.length === 0 && emptyState) {
    return emptyState;
  }

  const table = (
    <SessionsTable
      columnOrder={columnOrder}
      extraColumnLabel={extraColumnLabel}
      groupBy={groupBy}
      items={rows}
      mode={mode}
      onColumnOrderChange={onColumnOrderChange}
      onSort={onSort}
      renderExtraColumn={
        renderExtraColumn
          ? (row) => {
              const item = itemById.get(row.id);
              return item ? renderExtraColumn(item) : null;
            }
          : undefined
      }
      renderIssues={renderIssues}
      renderName={(row, className) => {
        const item = itemById.get(row.id);
        return (
          <span className="flex min-w-0 items-center gap-1.5">
            {item ? (
              <Link
                className={`${className} min-w-0`}
                href={getSessionHref(item)}
              >
                {row.name}
              </Link>
            ) : (
              <span className={`${className} min-w-0`}>{row.name}</span>
            )}

            {renderCommentTag(item)}
          </span>
        );
      }}
      renderPriority={
        showPriorityColumn ? renderSessionPriorityCell : undefined
      }
      renderProjects={renderProjects}
      renderTags={showTagsColumn ? renderSessionTagsCell : undefined}
      sortBy={sortBy}
      sortDir={sortDir}
      visibleColumns={visibleColumns}
    />
  );

  if (hostScroll) {
    return table;
  }

  return (
    <div
      className="scrollbar-overlay overflow-x-auto"
      style={{ "--grid-table-surface": "var(--card)" } as CSSProperties}
    >
      {table}
    </div>
  );
}

function renderCommentTag(item: AgentSessionListItem | undefined): ReactNode {
  const count = item?.commentCount;
  if (isCountCellEmpty(count, false)) {
    return null;
  }
  return (
    <CountCell
      count={count}
      icon={<MessageSquareIcon aria-hidden className="size-3.5 shrink-0" />}
      noun={SESSION_COMMENTS_NOUN}
    />
  );
}

const SESSION_COMMENTS_NOUN: CountNoun = { one: "comment", other: "comments" };
