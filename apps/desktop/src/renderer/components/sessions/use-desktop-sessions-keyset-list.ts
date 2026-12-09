import { DEFAULT_TABLE_PAGE_SIZE } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { SESSION_SORT_RULES_QUERY_PARAM } from "@repo/api/src/types/agent-session-sort";
import type { AgentSessionQueryFilters } from "@repo/app/agents/data-source/agent-sessions-data-source";
import type { AgentSessionsKeysetWalk } from "@repo/app/agents/hooks/use-agent-sessions-keyset";
import { useAgentSessionsKeysetRead } from "@repo/app/agents/hooks/use-agent-sessions-keyset-groups";
import {
  type SessionSortDir,
  type SessionSortKey,
  type SessionSortRule,
  toSessionSortRuleParams,
} from "@repo/app/agents/lib/session-sort-group";
import type { SessionsGroupedView } from "@repo/app/agents/lib/sessions-keyset-grouping";
import { gateRestoredRead } from "@repo/app/shared/query/gate-restored-read";
import { type ReactNode, useMemo } from "react";
import type { DesktopSessionsListSourceState } from "../../shared-agent-sessions/desktop-session-source-precedence";
import { getDesktopSessionsWalkSourceState } from "../../shared-agent-sessions/desktop-sessions-source-presentation";

export type DesktopSessionsKeysetList = {
  items: AgentSessionListItem[];
  total: number;
};

export type DesktopSessionsKeysetListRead = {
  data: DesktopSessionsKeysetList | undefined;
  isLoading: boolean;
  isError: boolean;
  isLoadingError: boolean;
  isFetching: boolean;
  isPlaceholderData: false;
};

export function useDesktopSessionsKeysetList({
  enabled,
  filters,
  groupedView,
  isScopeReady,
}: {
  enabled: boolean;
  filters: AgentSessionQueryFilters;
  groupedView: SessionsGroupedView;
  isScopeReady: boolean;
}): {
  isTotalKnown: boolean;
  read: DesktopSessionsKeysetListRead;
  sourceState: DesktopSessionsListSourceState | undefined;
  sources: ReactNode;
  walk: AgentSessionsKeysetWalk;
} {
  const { walk, sources } = useAgentSessionsKeysetRead(filters, {
    enabled,
    groupedView,
    limit: DEFAULT_TABLE_PAGE_SIZE,
  });
  const { hasData, isError, rows, total } = walk;
  const list = useMemo(
    () => (hasData ? { items: rows, total: total ?? rows.length } : undefined),
    [hasData, rows, total]
  );
  const { data } = gateRestoredRead(isScopeReady, {
    data: list,
    isPending: !(hasData || isError),
  });
  return {
    isTotalKnown: total !== null,
    read: {
      data,
      isLoading: walk.isLoading,
      isError,
      isLoadingError: isError && !hasData,
      isFetching: walk.isFetching,
      isPlaceholderData: false,
    },
    sourceState:
      data === undefined ? undefined : getDesktopSessionsWalkSourceState(walk),
    sources,
    walk,
  };
}

export function buildSessionsKeysetFilters({
  pageDataFilters,
  secondarySorts,
  sortDir,
  sortKey,
}: {
  pageDataFilters: AgentSessionQueryFilters & { comparison?: unknown };
  secondarySorts: readonly SessionSortRule[];
  sortDir: SessionSortDir;
  sortKey: SessionSortKey | null;
}): AgentSessionQueryFilters {
  const {
    comparison: _comparison,
    limit: _limit,
    offset: _offset,
    ...filters
  } = pageDataFilters;
  if (!sortKey || secondarySorts.length === 0) {
    return filters;
  }
  return {
    ...filters,
    [SESSION_SORT_RULES_QUERY_PARAM]: toSessionSortRuleParams([
      { direction: sortDir, fieldId: sortKey },
      ...secondarySorts,
    ]),
  };
}
