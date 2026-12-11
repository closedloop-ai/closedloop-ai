import type {
  AgentSessionListItem,
  AgentSessionUsageSummary,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import type { SessionsCsvExportMenuItem } from "@repo/app/agents/components/sessions/sessions-csv-export-menu-item";
import type { SessionsListPagedSource } from "@repo/app/agents/components/sessions/sessions-list-surface-v2-props";
import type { SessionFacetFilters } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import type {
  SessionSortDir,
  SessionSortKey,
  SessionSortRule,
} from "@repo/app/agents/lib/session-sort-group";
import type { SessionComparisonRead } from "@repo/app/agents/lib/session-summary-deltas";
import type { SessionsGroupedView } from "@repo/app/agents/lib/sessions-keyset-grouping";
import type { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import type { SessionsViewMemory } from "@repo/app/agents/lib/sessions-remembered-view";
import type { TimezoneMode } from "@repo/app/shared/lib/date-window-timezone-mode";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { ReactNode } from "react";
import type { useSessionsGitHubConnectGate } from "./sessions-summary-cards-with-github-connect";

export type SessionsSurfaceInput = {
  columnOrder: readonly string[] | undefined;
  columnWidths: Readonly<Record<string, number>>;
  dateRange: DateRange;
  effectiveFacetFilters: SessionFacetFilters;
  effectivePageIndex: number;
  errorRecoveryAction: ReactNode;
  facetFilters: SessionFacetFilters;
  getIssueHref: (artifact: SessionLinkedArtifact) => string | null;
  getSessionHref: (item: AgentSessionListItem) => string;
  githubConnectGate: ReturnType<typeof useSessionsGitHubConnectGate>;
  groupBy: SessionGroupBy;
  handleClearFilters: () => void;
  handleDateRangeChange: (next: DateRange) => void;
  timezoneMode: TimezoneMode;
  handleTimezoneModeChange: ((next: TimezoneMode) => void) | undefined;
  handleFiltersChange: (next: SessionFacetFilters) => void;
  handleRemoveSelectedUser: (nextFilters: SessionFacetFilters) => void;
  handleScopeChange: (delta: {
    clearScopeUser: boolean;
    dateRange: DateRange | null;
    facets: SessionFacetFilters;
  }) => void;
  handleSort: (column: string, direction: SortDirection) => void;
  hasActiveFilters: boolean;
  hasConnectedAgent: boolean | undefined;
  hasSessionsOutsideWindow: boolean | undefined;
  hiddenSummaryCards: ReadonlySet<string>;
  honestLoadingEnabled: boolean | undefined;
  isListPending: boolean;
  isListUnavailable: boolean;
  isPlaceholderPage: boolean;
  isSessionsReadReady: boolean;
  isSummaryLoading: boolean;
  isSummaryLoadingError: boolean;
  items: AgentSessionListItem[];
  listReadState: SessionsListReadState;
  listFilters: Parameters<typeof SessionsCsvExportMenuItem>[0]["filters"];
  markPageReset: () => void;
  onboardingAction: ReactNode;
  onGroupedViewChange: (view: SessionsGroupedView) => void;
  pagedSource: SessionsListPagedSource;
  pageSize: number;
  projectFacetEnabled: boolean | undefined;
  replacePage: (nextPage: number) => void;
  resetView: () => void;
  selectedUserId: string | null;
  setColumnOrder: (nextOrder: string[]) => void;
  setColumnWidth: (columnId: string, widthPx: number) => void;
  setGroupBy: (next: SessionGroupBy) => void;
  setScrollContainer: (node: HTMLElement | null) => void;
  setSecondarySorts: (next: readonly SessionSortRule[]) => void;
  setSort: (sortKey: SessionSortKey | null, sortDir: SessionSortDir) => void;
  secondarySorts: readonly SessionSortRule[];
  sortDir: SessionSortDir;
  sortKey: SessionSortKey | null;
  summaryComparisonRead: SessionComparisonRead;
  summaryUsage: AgentSessionUsageSummary | undefined;
  toggleColumn: (id: string) => void;
  toggleSummaryCard: (id: string) => void;
  total: number;
  viewMemory: SessionsViewMemory;
  visibleColumns: Set<string>;
};
