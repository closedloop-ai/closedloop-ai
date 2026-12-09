import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import type { AgentSessionListPageInfo } from "@repo/api/src/types/agent-session-list-contract";
import type {
  SessionsSeamCellRenderer,
  SessionTableRow,
} from "@repo/app/agents/lib/session-list-row";
import type { GridTableV2Mode } from "@repo/design-system/components/ui/grid-table-v2";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import type {
  TableFieldOption,
  TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { GridRowSelectionController } from "@repo/design-system/hooks/use-grid-row-selection";
import type { ReactNode } from "react";
import type { PagedListGroupedContinuation } from "../../../shared/hooks/use-paged-list-surface";
import type { TimezoneMode } from "../../../shared/lib/date-window-timezone-mode";
import type { DateRange } from "../../../shared/lib/format-utils";
import type { LoadingStallPhase } from "../../../shared/lib/loading-stall-phase";
import type { PagedListSource } from "../../../shared/lib/paged-list-source";
import type { AgentSessionsKeysetGrouping } from "../../data-source/agent-sessions-keyset";
import type {
  SessionOwnerNameResolver,
  SessionProjectNameResolver,
} from "../../lib/session-active-filter-chips";
import type { SessionFacetFilters } from "../../lib/session-filter-adapter";
import type { SessionsGroupedView } from "../../lib/sessions-keyset-grouping";
import type { SessionsGroupLinkMemory } from "../../lib/sessions-remembered-view";
import type { SessionsCustomFieldsController } from "./sessions-list-custom-fields";
import type {
  SessionsFavoriteController,
  SessionsGroupDropController,
  SessionsInlineCreateController,
} from "./sessions-list-interactions";
import type { SessionsSavedViewsController } from "./sessions-list-saved-views";
import type { SessionsSummaryCardsPassthrough } from "./sessions-list-summary-band";
import type { SessionsListViewController } from "./sessions-list-view-state";

export type SessionsListSurfaceV2Props = {
  bulkActions?:
    | readonly TableBulkActionDescriptor[]
    | ((
        selectedRows: readonly SessionTableRow[]
      ) => readonly TableBulkActionDescriptor[]);
  className?: string;
  columnOrder?: readonly string[];
  columnWidths?: Readonly<Record<string, number>>;
  controlledView?: SessionsListViewController;
  customFields?: SessionsCustomFieldsController;
  errorRecoveryAction?: ReactNode;
  exportItem?: ReactNode;
  favorites?: SessionsFavoriteController;
  getSessionHref?: (row: SessionTableRow) => string | null;
  groupDrop?: SessionsGroupDropController;
  groupOptions?: readonly TableFieldOption[];
  hasConnectedAgent?: boolean;
  hasSessionsOutsideWindow?: boolean;
  maxOffset?: number;
  maxSortRules?: number;
  includeProjectFilter?: boolean;
  hiddenSummaryCards?: ReadonlySet<string>;
  initialDateRange?: DateRange;
  initialFacets?: SessionFacetFilters;
  initialGrouping?: TableGroupingState;
  initialScopeUserId?: string | null;
  initialSearch?: string;
  inlineCreate?: SessionsInlineCreateController;
  isError?: boolean;
  isLoading?: boolean;
  isPending?: boolean;
  isPlaceholderPage?: boolean;
  isSyncing?: boolean;
  loadingLabel?: string;
  mode?: GridTableV2Mode;
  onColumnOrderChange?: (nextOrder: string[]) => void;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  onResetView?: () => void;
  onAddField?: () => void;
  onRetry?: () => void;
  onToggleSummaryCard?: (cardId: string) => void;
  onboardingAction?: ReactNode;
  pageInfo?: AgentSessionListPageInfo;
  pageSize?: number;
  pagedSource?: SessionsListPagedSource;
  onGroupedViewChange?: (view: SessionsGroupedView) => void;
  groupLinkMemory?: SessionsGroupLinkMemory;
  renderIssues?: SessionsSeamCellRenderer;
  renderProjects?: SessionsSeamCellRenderer;
  renderTags?: SessionsSeamCellRenderer;
  renderPriority?: SessionsSeamCellRenderer;
  resolveOwnerName?: SessionOwnerNameResolver;
  resolveProjectName?: SessionProjectNameResolver;
  rows: readonly SessionTableRow[];
  timezoneMode?: TimezoneMode;
  onTimezoneModeChange?: (mode: TimezoneMode) => void;
  selection?: GridRowSelectionController;
  savedViews?: SessionsSavedViewsController;
  stallPhase?: LoadingStallPhase;
  summaryCards?: SessionsSummaryCardsPassthrough;
  tableScrollRef?: (node: HTMLElement | null) => void;
  toolbarPrimary?: ReactNode;
  toolbarTrailing?: ReactNode;
  usage: AgentSessionUsageSummary | undefined;
};

export type SessionsListPagedSource = PagedListSource<
  unknown,
  AgentSessionsKeysetGrouping
> &
  SessionsGroupedCells;

export type SessionsGroupedCells = {
  cellRowIds?: Readonly<Record<string, readonly string[]>>;
  groupedContinuation?: PagedListGroupedContinuation;
  isFirstPageLoading?: boolean;
  hasUnloadedCells?: boolean;
  isContinuationError?: boolean;
};
