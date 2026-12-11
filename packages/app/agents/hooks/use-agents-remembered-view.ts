"use client";

import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type {
  AgentComponentFacetCounts,
  AgentComponentFilters,
} from "@repo/api/src/utils/agent-component-reduce";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { DateRange } from "../../shared/lib/format-utils";
import {
  type RememberedUniverse,
  RememberedUniverseStatus,
} from "../../shared/remembered-view/remembered-view-field";
import type { RememberedUniverses } from "../../shared/remembered-view/remembered-view-policy";
import { rosterUniverse } from "../../shared/remembered-view/roster-universe";
import { useListRouteSearch } from "../../shared/remembered-view/use-list-route-search";
import { useRememberedView } from "../../shared/remembered-view/use-remembered-view";
import {
  LIST_SEARCH_PARAM,
  useRememberedViewListWriter,
  writeListSearchParam,
} from "../../shared/remembered-view/use-remembered-view-list-writer";
import { ALL_TYPES } from "../lib/agents-empty-state-copy";
import {
  AGENTS_REMEMBERED_VIEW,
  AGENTS_UNIVERSE_FACETS,
  type AgentsRememberedFields,
} from "../lib/agents-remembered-view";
import {
  parseSessionsPageIndex,
  SESSIONS_PAGE_PARAM,
  writeSessionsPageParam,
} from "../lib/session-pagination";
import type { useAgentComponentsViewState } from "./use-agent-components-view-state";

export function useAgentsRememberedView(
  viewState: ReturnType<typeof useAgentComponentsViewState>,
  universes?: RememberedUniverses<AgentsRememberedFields>
) {
  const view = useRememberedView(AGENTS_REMEMBERED_VIEW, {
    store: viewState.rememberedStore,
    universes,
  });
  const writeList = useRememberedViewListWriter(view);
  const { apply } = view;
  const visit = useListRouteSearch(AGENTS_REMEMBERED_VIEW.route).params;
  const search = visit.get(LIST_SEARCH_PARAM) ?? "";
  const page = parseSessionsPageIndex(visit.get(SESSIONS_PAGE_PARAM));

  const changePage = useCallback(
    (next: number) =>
      writeList((params) =>
        writeSessionsPageParam(params, Math.max(0, Math.trunc(next) || 0))
      ),
    [writeList]
  );
  const selectKind = useCallback(
    (value: string) => {
      const kind = AGENTS_REMEMBERED_VIEW.fields.kind.parse(value || ALL_TYPES);
      if (kind !== undefined && apply({ kind })) {
        changePage(0);
      }
    },
    [apply, changePage]
  );
  const changeFilters = useCallback(
    (next: AgentComponentFilters) => {
      const searched = next.search !== search;
      if (apply({ filters: { ...next, kinds: [], search: "" } }) || searched) {
        writeList((params) => {
          writeListSearchParam(params, next.search);
          writeSessionsPageParam(params, 0);
        });
      }
    },
    [apply, search, writeList]
  );
  const changeTimeRange = useCallback(
    (timeRange: DateRange) => {
      if (apply({ timeRange })) {
        changePage(0);
      }
    },
    [apply, changePage]
  );

  const { kind, filters } = view.value;
  const shownFilters = useMemo(
    (): AgentComponentFilters => ({
      ...filters,
      kinds: kind === ALL_TYPES ? NO_KINDS : [kind],
      search,
    }),
    [filters, kind, search]
  );

  return {
    changeFilters,
    changePage,
    changeTimeRange,
    filters: shownFilters,
    isReady: view.isReady,
    page,
    resetView: view.reset,
    selectKind,
    value: view.value,
  };
}

export function useAgentsFacetUniverses(): readonly [
  RememberedUniverses<AgentsRememberedFields>,
  Dispatch<SetStateAction<RememberedUniverse>>,
] {
  const [universe, setUniverse] =
    useState<RememberedUniverse>(PENDING_UNIVERSE);
  const universes = useMemo(() => ({ filters: universe }), [universe]);
  return [universes, setUniverse];
}

export function useSettledAgentsFacetUniverse(
  setUniverse: Dispatch<SetStateAction<RememberedUniverse>>,
  facets: AgentComponentFacetCounts,
  settled: boolean
): void {
  useEffect(() => {
    const universe = settled
      ? rosterUniverse<AgentComponentFilters>(
          AGENTS_UNIVERSE_FACETS.map((facet) => ({
            facet,
            ids: facets[facet].map((option) => option.id),
            needed: true,
          }))
        )
      : undefined;
    if (!universe) {
      return;
    }
    setUniverse((previous) =>
      previous.status === RememberedUniverseStatus.Complete &&
      sameMembers(previous.members, universe.members)
        ? previous
        : universe
    );
  }, [facets, settled, setUniverse]);
}

const NO_KINDS: AgentComponentKind[] = [];

const PENDING_UNIVERSE: RememberedUniverse = {
  members: new Set(),
  status: RememberedUniverseStatus.Pending,
};

function sameMembers(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((member) => b.has(member));
}
