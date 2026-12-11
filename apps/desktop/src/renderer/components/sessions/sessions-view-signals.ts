import { resolveSessionsNonWindowFiltersActive } from "@repo/app/agents/components/sessions/sessions-list-surface-model";
import { useHasConnectedAgent } from "@repo/app/agents/hooks/use-has-connected-agent";
import {
  type SessionsOutsideWindowProbe,
  useSessionsOutsideWindow,
} from "@repo/app/agents/hooks/use-sessions-outside-window";
import type { SessionFacetFilters } from "@repo/app/agents/lib/session-filter-adapter";
import type { DateRange } from "@repo/app/shared/lib/format-utils";

export function useDesktopHasConnectedAgent(
  isCloudMode: boolean
): boolean | undefined {
  const hasConnectedAgentQuery = useHasConnectedAgent({ enabled: isCloudMode });
  return isCloudMode ? hasConnectedAgentQuery.data : true;
}

export function hasCurrentListData({
  isPlaceholderData,
  list,
}: {
  isPlaceholderData: boolean;
  list?: { items: readonly unknown[] };
}): boolean {
  return !isPlaceholderData && list !== undefined;
}

export function useDesktopSessionsOutsideWindow({
  dateRange,
  facetFilters,
  hasSettledListData,
  knownTotal,
  search,
}: {
  dateRange: DateRange;
  facetFilters: SessionFacetFilters;
  hasSettledListData: boolean;
  knownTotal: number | undefined;
  search: string | undefined;
}): SessionsOutsideWindowProbe {
  return useSessionsOutsideWindow({
    customWindowActive: false,
    dateRange,
    isListSettledEmpty: hasSettledListData && knownTotal === 0,
    otherFiltersActive: resolveSessionsNonWindowFiltersActive({
      facets: facetFilters,
      isServerDriven: true,
      scopeUserId: null,
      search: search ?? "",
    }),
  });
}
