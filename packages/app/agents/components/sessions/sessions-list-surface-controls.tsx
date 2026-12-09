"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { GridTableV2Group } from "@repo/design-system/components/ui/grid-table-v2";
import { toast } from "@repo/design-system/components/ui/sonner";
import type {
  TableGroupingState,
  TableSortRule,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { SessionsGroupDropController } from "./sessions-list-interactions";
import { toggleSetMember } from "./sessions-list-surface-model";
import { toSessionsListSortField } from "./sessions-list-surface-rows";
import type {
  SessionsListSortRule,
  SessionsListViewPatch,
} from "./sessions-list-view-state";
import {
  resolveHiddenSummaryCardIds,
  type SessionsSummaryCardId,
  sessionsSummaryCardOptions,
} from "./sessions-summary-card-visibility";

export function summaryCardMetricOptions(
  hiddenCardIds: ReadonlySet<string> | undefined,
  onToggleSummaryCard: ((cardId: string) => void) | undefined,
  labels?: Readonly<Record<SessionsSummaryCardId, string>>
) {
  if (!onToggleSummaryCard || hiddenCardIds === undefined) {
    return;
  }
  return sessionsSummaryCardOptions(labels);
}

export function resolveSummaryCardToggle(
  updateView: (patch: SessionsListViewPatch) => void,
  hostHiddenCardIds: ReadonlySet<string> | undefined,
  onToggleSummaryCard: ((cardId: string) => void) | undefined
) {
  return (cardId: string) => {
    updateView((current) => ({
      hiddenSummaryCardIds: toggleSetMember(
        resolveHiddenSummaryCardIds(
          current.hiddenSummaryCardIds,
          hostHiddenCardIds
        ),
        cardId
      ),
    }));
    onToggleSummaryCard?.(cardId);
  };
}

export function resolveGroupDropHandler(
  controller: SessionsGroupDropController | undefined,
  grouping: TableGroupingState
):
  | ((
      row: SessionTableRow,
      group: GridTableV2Group<SessionTableRow>,
      subgroup?: GridTableV2Group<SessionTableRow>
    ) => void)
  | undefined {
  const primaryFieldId = grouping.primary.fieldId;
  const secondaryFieldId = grouping.secondary.fieldId;
  const movable = (fieldId: string | null) =>
    Boolean(fieldId && controller?.canMove(fieldId));
  if (!(controller && (movable(primaryFieldId) || movable(secondaryFieldId)))) {
    return;
  }
  return (row, group, subgroup) => {
    const destination = subgroup ?? group;
    const fieldId = subgroup ? grouping.secondary.fieldId : primaryFieldId;
    if (!(fieldId && controller.canMove(fieldId))) {
      return;
    }
    if (destination.value === undefined) {
      return;
    }
    Promise.resolve(
      controller.onMove(row, fieldId, destination.key, destination.value)
    ).catch(() => toast.error("Couldn't move session"));
  };
}

export function toSessionsSortRules(
  sorts: readonly TableSortRule[]
): SessionsListSortRule[] {
  const resolved: SessionsListSortRule[] = [];
  for (const sort of sorts) {
    const fieldId = toSessionsListSortField(sort.fieldId);
    if (fieldId) {
      resolved.push({ direction: sort.direction, fieldId });
    }
  }
  return resolved;
}

export function resolveSessionsFooterPagination({
  changePageSize,
  isAwaitingClampedPage,
  isPending,
  isServerDriven,
  onPageSizeChange,
}: {
  changePageSize: (pageSize: number) => void;
  isAwaitingClampedPage: boolean;
  isPending: boolean;
  isServerDriven: boolean;
  onPageSizeChange: ((pageSize: number) => void) | undefined;
}): {
  isRangeUnsettled: boolean;
  onPageSizeChange?: (pageSize: number) => void;
} {
  const isRangeUnsettled = isPending || isAwaitingClampedPage;
  if (isServerDriven && !onPageSizeChange) {
    return { isRangeUnsettled };
  }
  return { isRangeUnsettled, onPageSizeChange: changePageSize };
}
