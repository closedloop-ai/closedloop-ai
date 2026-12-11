"use client";

import type {
  AgentSessionListItem,
  AgentSessionUsageSummary,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import { renderSessionPriorityCell } from "@repo/app/agents/components/sessions/session-priority-cell";
import { renderSessionTagsCell } from "@repo/app/agents/components/sessions/session-tags-cell";
import { SessionsListSurfaceV2 } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import type { SessionsListPagedSource } from "@repo/app/agents/components/sessions/sessions-list-surface-v2-props";
import { useSessionLinkedEntitySeams } from "@repo/app/agents/components/sessions/use-session-linked-entity-seams";
import { useSessionsBulkTagActions } from "@repo/app/agents/components/sessions/use-sessions-bulk-tag-actions";
import { useSessionsFavoritesController } from "@repo/app/agents/components/sessions/use-sessions-favorites-controller";
import { useSessionsRegisteredBulkActions } from "@repo/app/agents/components/sessions/use-sessions-registered-bulk-actions";
import { useSessionOwnerNameResolver } from "@repo/app/agents/hooks/use-session-owner-name-resolver";
import { useSessionProjectNameResolver } from "@repo/app/agents/hooks/use-session-project-name-resolver";
import { useSessionsCustomFieldsController } from "@repo/app/agents/hooks/use-sessions-custom-fields-controller";
import { useSessionsHostControlledView } from "@repo/app/agents/hooks/use-sessions-host-controlled-view";
import { hideSessionGroupedColumn } from "@repo/app/agents/lib/session-grouping";
import {
  isSyncStateFoldActive,
  toSessionTableRowWithSyncFold,
} from "@repo/app/agents/lib/session-status-fold";
import type { SessionsGroupedView } from "@repo/app/agents/lib/sessions-keyset-grouping";
import type { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import {
  SESSIONS_HOST_GROUP_OPTIONS,
  type SessionsHostViewState,
} from "@repo/app/agents/lib/sessions-list-view-adapter";
import type { SessionsViewMemory } from "@repo/app/agents/lib/sessions-remembered-view";
import { SESSION_COUNT_SITE } from "@repo/app/shared/counts/session-count-population-reconciliation";
import { useCoarseNow } from "@repo/app/shared/hooks/use-coarse-now";
import type { TimezoneMode } from "@repo/app/shared/lib/date-window-timezone-mode";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import type { ComponentProps, ReactNode } from "react";
import { useCallback, useMemo } from "react";

export const SESSIONS_LIST_FOOTER_COUNT_SITE =
  SESSION_COUNT_SITE.SessionsListFooterOrg;

export function SessionsListV2Host({
  columnOrder,
  columnWidths,
  errorRecoveryAction,
  exportItem,
  getSessionHref,
  getIssueHref,
  hasConnectedAgent,
  hasSessionsOutsideWindow,
  hiddenSummaryCards,
  hostView,
  isListPending,
  onTimezoneModeChange,
  timezoneMode,
  isPlaceholderPage,
  listReadState,
  items,
  onColumnOrderChange,
  onColumnWidthChange,
  onGroupedViewChange,
  onHostViewChange,
  onResetView,
  onToggleSummaryCard,
  onboardingAction,
  onRetry,
  pageSize,
  pagedSource,
  projectFacetEnabled,
  summaryCards,
  summaryIsLoading,
  tableScrollRef,
  total,
  usage,
  viewMemory,
}: {
  columnOrder?: readonly string[];
  columnWidths?: Readonly<Record<string, number>>;
  errorRecoveryAction?: ReactNode;
  exportItem?: ReactNode;
  getIssueHref?: (artifact: SessionLinkedArtifact) => string | null;
  getSessionHref: (item: AgentSessionListItem) => string;
  hasConnectedAgent?: boolean;
  hasSessionsOutsideWindow?: boolean;
  hiddenSummaryCards?: ReadonlySet<string>;
  hostView: SessionsHostViewState;
  isListPending: boolean;
  isPlaceholderPage?: boolean;
  listReadState: SessionsListReadState;
  items: readonly AgentSessionListItem[];
  onColumnOrderChange?: (nextOrder: string[]) => void;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;
  onGroupedViewChange?: (view: SessionsGroupedView) => void;
  onHostViewChange: (next: SessionsHostViewState) => void;
  onResetView?: () => void;
  onRetry?: () => void;
  onToggleSummaryCard?: (cardId: string) => void;
  onboardingAction?: ReactNode;
  pageSize: number;
  pagedSource?: SessionsListPagedSource;
  onTimezoneModeChange?: (mode: TimezoneMode) => void;
  timezoneMode?: TimezoneMode;
  projectFacetEnabled?: boolean;
  summaryCards?: ComponentProps<typeof SessionsListSurfaceV2>["summaryCards"];
  summaryIsLoading: boolean;
  tableScrollRef?: (node: HTMLElement | null) => void;
  total: number;
  usage: AgentSessionUsageSummary | undefined;
  viewMemory?: SessionsViewMemory;
}) {
  const now = useCoarseNow(SESSION_DURATION_TICK_MS);
  const foldActive = isSyncStateFoldActive(
    hideSessionGroupedColumn(hostView.visibleColumns, hostView.groupBy)
  );
  const rows = useMemo(
    () =>
      items.map((item) =>
        toSessionTableRowWithSyncFold(item, foldActive, { now })
      ),
    [items, foldActive, now]
  );

  const customFields = useSessionsCustomFieldsController(items);

  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items]
  );
  const { renderIssues, renderProjects } = useSessionLinkedEntitySeams({
    getIssueHref,
    itemById,
    rows,
    showLinkedEntityColumns: true,
  });

  const resolveOwnerName = useSessionOwnerNameResolver({
    scopeUserId: hostView.scopeUserId,
    selectedUserIds: hostView.facets.userIds,
    usage,
  });
  const resolveProjectName = useSessionProjectNameResolver({
    enabled: projectFacetEnabled === true,
    selectedProjectIds: hostView.facets.projectIds,
    usage,
  });

  const { controlledView, resetLocalView } = useSessionsHostControlledView({
    customFields,
    hostView,
    listReadState,
    memory: viewMemory,
    onHostViewChange,
    total,
  });

  const handleResetView = useCallback(() => {
    resetLocalView();
    onResetView?.();
  }, [onResetView, resetLocalView]);

  const tagActions = useSessionsBulkTagActions(rows);
  const favorites = useSessionsFavoritesController(true);
  const bulkActions = useSessionsRegisteredBulkActions({
    favorites,
    items,
    tagActions,
  });

  const resolveSessionHref = useCallback(
    (row: { id: string }) => {
      const item = itemById.get(row.id);
      return item ? getSessionHref(item) : null;
    },
    [itemById, getSessionHref]
  );

  return (
    <>
      <SessionsListSurfaceV2
        bulkActions={bulkActions.actions}
        columnOrder={columnOrder}
        columnWidths={columnWidths}
        controlledView={controlledView}
        customFields={customFields}
        errorRecoveryAction={errorRecoveryAction}
        exportItem={exportItem}
        favorites={favorites}
        getSessionHref={resolveSessionHref}
        groupLinkMemory={viewMemory}
        groupOptions={SESSIONS_HOST_GROUP_OPTIONS}
        hasConnectedAgent={hasConnectedAgent}
        hasSessionsOutsideWindow={hasSessionsOutsideWindow}
        hiddenSummaryCards={hiddenSummaryCards}
        includeProjectFilter={projectFacetEnabled}
        isLoading={summaryIsLoading}
        isPending={isListPending}
        isPlaceholderPage={isPlaceholderPage}
        onboardingAction={onboardingAction}
        onColumnOrderChange={onColumnOrderChange}
        onColumnWidthChange={onColumnWidthChange}
        onGroupedViewChange={onGroupedViewChange}
        onResetView={onResetView ? handleResetView : undefined}
        onRetry={onRetry}
        onTimezoneModeChange={onTimezoneModeChange}
        onToggleSummaryCard={onToggleSummaryCard}
        pagedSource={pagedSource}
        pageSize={pageSize}
        renderIssues={renderIssues}
        renderPriority={renderSessionPriorityCell}
        renderProjects={renderProjects}
        renderTags={renderSessionTagsCell}
        resolveOwnerName={resolveOwnerName}
        resolveProjectName={resolveProjectName}
        rows={rows}
        summaryCards={summaryCards}
        tableScrollRef={tableScrollRef}
        timezoneMode={timezoneMode}
        usage={usage}
      />
      {bulkActions.confirmationDialog}
    </>
  );
}
