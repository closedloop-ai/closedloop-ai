"use client";

import { useCallback, useMemo } from "react";
import type { RememberedUniverses } from "../../shared/remembered-view/remembered-view-policy";
import type { RememberedViewStore } from "../../shared/remembered-view/remembered-view-stores";
import {
  type RememberedView,
  useRememberedView,
} from "../../shared/remembered-view/use-remembered-view";
import { useRememberedViewListWriter } from "../../shared/remembered-view/use-remembered-view-list-writer";
import type { SessionFacetFilters } from "../lib/session-filter-adapter";
import type { SessionGroupBy } from "../lib/session-grouping";
import { writeSessionsPageParam } from "../lib/session-pagination";
import { SESSIONS_SELECTED_USER_PARAM } from "../lib/session-url-scope-params";
import {
  type SessionsHostLocalView,
  toSessionGroupBy,
} from "../lib/sessions-list-view-adapter";
import type { SessionsRememberedFields } from "../lib/sessions-remembered-fields";
import {
  SESSIONS_REMEMBERED_VIEW,
  type SessionsViewMemory,
  sessionsRememberedGrouping,
  toSessionsRememberedLocalView,
} from "../lib/sessions-remembered-view";
import type { SessionsListParamsReplacer } from "./use-sessions-list-url-writers";
export type SessionsRememberedView = {
  readonly facetFilters: SessionFacetFilters;
  readonly scopeUserId: string | null;
  readonly setFacetFilters: (
    next: SessionFacetFilters,
    clearedParamKeys?: readonly string[]
  ) => boolean;
  readonly groupBy: SessionGroupBy;
  readonly setGroupBy: (next: SessionGroupBy) => void;
  readonly viewMemory: SessionsViewMemory;
  readonly resetView: () => void;
  readonly replaceListParams: SessionsListParamsReplacer;
  readonly isReady: boolean;
  readonly rememberedView: RememberedView<SessionsRememberedFields>;
};

export function useSessionsRememberedView({
  ownerScope,
  store,
  universes,
}: {
  ownerScope: boolean;
  store: RememberedViewStore<SessionsRememberedFields>;
  universes?: RememberedUniverses<SessionsRememberedFields>;
}): SessionsRememberedView {
  const view = useRememberedView(SESSIONS_REMEMBERED_VIEW, {
    store,
    universes,
  });
  const { apply, setCollapsedGroups, setGroupBy, value } = view;
  const writeList = useRememberedViewListWriter(view, {
    extra: writeFirstPage,
  });
  const replaceListParams = useCallback<SessionsListParamsReplacer>(
    (pageIndex, clearParamKeys, writeExtraParams) =>
      writeList((params) => {
        for (const key of clearParamKeys ?? []) {
          params.delete(key);
        }
        writeSessionsPageParam(params, pageIndex ?? 0);
        writeExtraParams?.(params);
      }),
    [writeList]
  );

  const setFacetFilters = useCallback(
    (next: SessionFacetFilters, clearedParamKeys: readonly string[] = []) =>
      apply({
        facetFilters: next,
        ...(clearedParamKeys.includes(SESSIONS_SELECTED_USER_PARAM)
          ? { selectedUserId: null }
          : {}),
      }),
    [apply]
  );

  const setLocalView = useCallback(
    (next: SessionsHostLocalView) => {
      const regrouped =
        JSON.stringify(next.grouping) !==
        JSON.stringify(sessionsRememberedGrouping(value));
      apply({
        ...(regrouped
          ? {
              groupBy: toSessionGroupBy(next.grouping),
              subGrouping: next.grouping,
            }
          : {}),
        customFieldFilters: [...next.customFieldFilters],
        hiddenCustomFieldColumnIds: sameIds(
          next.hiddenCustomFieldColumnIds,
          value.hiddenCustomFieldColumnIds
        )
          ? value.hiddenCustomFieldColumnIds
          : [...next.hiddenCustomFieldColumnIds],
      });
    },
    [apply, value]
  );

  const localView = useMemo(
    () =>
      toSessionsRememberedLocalView({
        customFieldFilters: value.customFieldFilters,
        hiddenCustomFieldColumnIds: value.hiddenCustomFieldColumnIds,
        subGrouping: value.subGrouping,
      }),
    [
      value.customFieldFilters,
      value.hiddenCustomFieldColumnIds,
      value.subGrouping,
    ]
  );

  const viewMemory = useMemo(
    (): SessionsViewMemory => ({
      collapsedGroups: value.collapsedGroups,
      localView,
      setCollapsedGroups,
      setLocalView,
    }),
    [localView, setCollapsedGroups, setLocalView, value.collapsedGroups]
  );

  return {
    facetFilters: value.facetFilters,
    groupBy: value.groupBy,
    isReady: view.isReady,
    rememberedView: view,
    replaceListParams,
    resetView: view.reset,
    scopeUserId: ownerScope ? value.selectedUserId : null,
    setFacetFilters,
    setGroupBy,
    viewMemory,
  };
}

function writeFirstPage(params: URLSearchParams): void {
  writeSessionsPageParam(params, 0);
}

function sameIds(
  next: ReadonlySet<string>,
  shown: readonly string[] | null
): boolean {
  const ids = shown ?? [];
  return next.size === ids.length && ids.every((id) => next.has(id));
}
