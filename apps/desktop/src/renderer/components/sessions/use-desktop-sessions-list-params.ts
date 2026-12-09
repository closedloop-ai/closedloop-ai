import {
  type SessionsRememberedView,
  useSessionsRememberedView,
} from "@repo/app/agents/hooks/use-sessions-remembered-view";
import { useSessionsRosterUniverses } from "@repo/app/agents/hooks/use-sessions-roster-universes";
import type {
  SessionSortDir,
  SessionSortKey,
} from "@repo/app/agents/lib/session-sort-group";
import type { SessionsRememberedFields } from "@repo/app/agents/lib/sessions-remembered-fields";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import type { RememberedViewStore } from "@repo/app/shared/remembered-view/remembered-view-stores";
import {
  type SessionsListUrlWriters,
  useSessionsListUrlWriters,
} from "./use-sessions-list-url-writers";

export function useDesktopSessionsListParams({
  rememberedStore,
  searchParam,
  setDateRange,
  setSort,
}: {
  rememberedStore: RememberedViewStore<SessionsRememberedFields>;
  searchParam: string;
  setDateRange: (next: DateRange) => void;
  setSort: (sortKey: SessionSortKey | null, sortDir: SessionSortDir) => void;
}): SessionsListUrlWriters &
  Pick<
    SessionsRememberedView,
    | "facetFilters"
    | "groupBy"
    | "replaceListParams"
    | "resetView"
    | "setFacetFilters"
    | "setGroupBy"
    | "viewMemory"
  > {
  const universes = useSessionsRosterUniverses(rememberedStore);
  const remembered = useSessionsRememberedView({
    ownerScope: false,
    store: rememberedStore,
    universes,
  });
  const { facetFilters, replaceListParams, setFacetFilters } = remembered;
  const writers = useSessionsListUrlWriters({
    replaceListParams,
    searchParam,
    setDateRange,
    setFacetFilters,
    setSort,
  });

  return {
    ...writers,
    facetFilters,
    groupBy: remembered.groupBy,
    replaceListParams,
    resetView: remembered.resetView,
    setFacetFilters,
    setGroupBy: remembered.setGroupBy,
    viewMemory: remembered.viewMemory,
  };
}
