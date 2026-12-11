"use client";

import { useCallback, useMemo, useState } from "react";
import type { SessionsCustomFieldsController } from "../components/sessions/sessions-list-custom-fields";
import { buildSessionsCustomFieldColumns } from "../components/sessions/sessions-list-custom-fields";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  type SessionsListViewController,
  type SessionsListViewState,
} from "../components/sessions/sessions-list-view-state";
import {
  isSessionsListReadTotalKnown,
  type SessionsListReadState,
} from "../lib/sessions-list-read-state";
import {
  DEFAULT_SESSIONS_HOST_LOCAL_VIEW,
  reconcileSessionsGrouping,
  reconcileSessionsVisibleColumns,
  type SessionsHostLocalView,
  type SessionsHostViewState,
  toHiddenCustomFieldColumnIds,
  toSessionsHostViewState,
  toSessionsListViewState,
} from "../lib/sessions-list-view-adapter";
import type { SessionsViewMemory } from "../lib/sessions-remembered-view";

export function useSessionsHostControlledView({
  customFields,
  hostView,
  listReadState,
  memory,
  onHostViewChange,
  total,
}: {
  customFields: SessionsCustomFieldsController | undefined;
  hostView: SessionsHostViewState;
  listReadState: SessionsListReadState;
  memory?: Pick<SessionsViewMemory, "localView" | "setLocalView">;
  onHostViewChange: (next: SessionsHostViewState) => void;
  total: number;
}): {
  controlledView: SessionsListViewController;
  resetLocalView: () => void;
} {
  const [mountLocalView, setMountLocalView] = useState<SessionsHostLocalView>(
    DEFAULT_SESSIONS_HOST_LOCAL_VIEW
  );
  const localView = memory?.localView ?? mountLocalView;
  const setLocalView = memory?.setLocalView ?? setMountLocalView;

  const customFieldColumnIds = useMemo(
    () =>
      buildSessionsCustomFieldColumns(customFields).map((column) => column.id),
    [customFields]
  );

  const hasMemory = memory !== undefined;
  const resetLocalView = useCallback(() => {
    if (hasMemory) {
      return;
    }
    setMountLocalView((current) => ({
      ...current,
      hiddenCustomFieldColumnIds:
        DEFAULT_SESSIONS_HOST_LOCAL_VIEW.hiddenCustomFieldColumnIds,
    }));
  }, [hasMemory]);

  const controlledView = useMemo(() => {
    const persisted = toSessionsListViewState(hostView);
    const totalRowsKnown = isSessionsListReadTotalKnown({
      state: listReadState,
      totalRows: total,
    });
    return {
      onChange: (next: SessionsListViewState) => {
        const nextLocalView: SessionsHostLocalView = {
          customFieldFilters:
            next.customFieldFilters ?? EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
          grouping: next.grouping,
          hiddenCustomFieldColumnIds: toHiddenCustomFieldColumnIds(
            next.visibleColumnIds,
            customFieldColumnIds
          ),
        };
        if (!isSameLocalView(localView, nextLocalView)) {
          setLocalView(nextLocalView);
        }
        onHostViewChange(toSessionsHostViewState(next));
      },
      readState: listReadState,
      ...(totalRowsKnown ? { totalRows: total } : {}),
      value: {
        ...persisted,
        customFieldFilters: localView.customFieldFilters,
        grouping: reconcileSessionsGrouping(
          hostView.groupBy,
          localView.grouping
        ),
        visibleColumnIds: reconcileSessionsVisibleColumns(
          persisted.visibleColumnIds,
          customFieldColumnIds,
          localView.hiddenCustomFieldColumnIds
        ),
      },
    };
  }, [
    customFieldColumnIds,
    hostView,
    listReadState,
    localView,
    onHostViewChange,
    setLocalView,
    total,
  ]);

  return { controlledView, resetLocalView };
}

function isSameLocalView(
  current: SessionsHostLocalView,
  next: SessionsHostLocalView
): boolean {
  return (
    current.customFieldFilters === next.customFieldFilters &&
    current.grouping === next.grouping &&
    current.hiddenCustomFieldColumnIds.size ===
      next.hiddenCustomFieldColumnIds.size &&
    [...next.hiddenCustomFieldColumnIds].every((columnId) =>
      current.hiddenCustomFieldColumnIds.has(columnId)
    )
  );
}
