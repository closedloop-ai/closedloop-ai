import type { SortDirection } from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import type { ListEmptyStateSignals } from "@repo/api/src/list-empty-state";
import type {
  AgentSessionListItem,
  AgentSessionUsageSummary,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import type { SessionsCustomFieldsController } from "@repo/app/agents/components/sessions/sessions-list-custom-fields";
import type { SessionsFavoriteController } from "@repo/app/agents/components/sessions/sessions-list-interactions";
import type { SessionsSummaryCardsPassthrough } from "@repo/app/agents/components/sessions/sessions-list-summary-band";
import type { SessionsListPagedSource } from "@repo/app/agents/components/sessions/sessions-list-surface-v2-props";
import type { SessionFacetFilters } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import type { SessionsSeamCellRenderer } from "@repo/app/agents/lib/session-list-row";
import type {
  SessionSortDir,
  SessionSortKey,
  SessionSortRule,
} from "@repo/app/agents/lib/session-sort-group";
import type { SessionsGroupedView } from "@repo/app/agents/lib/sessions-keyset-grouping";
import type { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import type { SessionsViewMemory } from "@repo/app/agents/lib/sessions-remembered-view";
import type { TimezoneMode } from "@repo/app/shared/lib/date-window-timezone-mode";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import type { LoadingStallPhase } from "@repo/app/shared/lib/loading-stall-phase";
import type { ProfilerOnRenderCallback, ReactNode } from "react";

export type DesktopSessionsSurfaceInput = {
  coachingLookbackDays: number | null;
  columnOrder: readonly string[] | undefined;
  favorites: SessionsFavoriteController | undefined;
  columnWidths: Readonly<Record<string, number>>;
  customFields: SessionsCustomFieldsController | undefined;
  dateRange: DateRange;
  emptySignals: ListEmptyStateSignals;
  errorRecoveryAction: ReactNode;
  facetFilters: SessionFacetFilters;
  getIssueHref:
    | ((artifact: SessionLinkedArtifact) => string | null)
    | undefined;
  groupBy: SessionGroupBy;
  handleClearFilters: () => void;
  handleDateRangeChange: (next: DateRange) => void;
  timezoneMode: TimezoneMode;
  handleTimezoneModeChange: ((next: TimezoneMode) => void) | undefined;
  handleFiltersChange: (next: SessionFacetFilters) => void;
  handleRetry: () => void;
  handleScopeChange: (delta: {
    dateRange: DateRange | null;
    facets: SessionFacetFilters;
    search: string | null;
  }) => void;
  handleSort: (column: string, direction: SortDirection) => void;
  hasConnectedAgent: boolean | undefined;
  hasRenderableData: boolean;
  hasSessionsOutsideWindow: boolean | undefined;
  hiddenSummaryCards: ReadonlySet<string>;
  hiddenSummaryCardIds: ReadonlySet<string> | undefined;
  isAuthenticated: boolean;
  isDateRangeSettled: boolean;
  isListPlaceholderPage: boolean;
  maxSortRules: number;
  listReadState: SessionsListReadState;
  isSessionsSyncing: boolean;
  isSummaryLoading: boolean;
  isSessionsTableLoading: boolean;
  items: AgentSessionListItem[];
  onColumnOrderChange: (nextOrder: string[]) => void;
  onColumnWidthChange: (columnId: string, widthPx: number) => void;
  onGroupedViewChange: (view: SessionsGroupedView) => void;
  onRenderCommit: ProfilerOnRenderCallback;
  page: number;
  pagedSource: SessionsListPagedSource;
  renderTags: SessionsSeamCellRenderer | undefined;
  resetView: () => void;
  sessionsExportItem: ReactNode;
  setGroupBy: (next: SessionGroupBy) => void;
  setPage: (next: number) => void;
  showLinkedEntityColumns: boolean;
  showPriorityColumn: boolean;
  search: string | undefined;
  secondarySorts: readonly SessionSortRule[];
  setSecondarySorts: (next: readonly SessionSortRule[]) => void;
  setSort: (sortKey: SessionSortKey | null, sortDir: SessionSortDir) => void;
  sortDir: SessionSortDir;
  sortKey: SessionSortKey | null;
  stallPhase: LoadingStallPhase;
  summaryCards: DesktopSessionsSummaryCardsInput;
  summaryUsage: AgentSessionUsageSummary | undefined;
  tableLoadingLabel: string | undefined;
  toggleColumn: (id: string) => void;
  toggleSummaryCard: (cardId: string) => void;
  total: number;
  usage: AgentSessionUsageSummary | undefined;
  viewMemory?: SessionsViewMemory;
  visibleColumns: Set<string>;
};

export type DesktopSessionsSummaryCardsInput = Omit<
  SessionsSummaryCardsPassthrough,
  "authenticated" | "githubConnect" | "githubConnected" | "wrapBelow"
>;
