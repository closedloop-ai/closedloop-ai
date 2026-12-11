"use client";

import type { TableToolbarSavedView } from "@repo/app/shared/components/table-toolbar-controls";
import { withMissingColumnsAtCanonicalSlots } from "@repo/design-system/lib/column-order";
import type { SavedViewCollection } from "@repo/design-system/lib/table-saved-views";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useMemo,
} from "react";
import {
  selectSavedView,
  useSavedViewActions,
} from "../../shared/hooks/use-saved-view-actions";
import { useRememberedSetter } from "../../shared/remembered-view/use-remembered-setter";
import type {
  ProjectColumnPreferences,
  ProjectViewState,
} from "../lib/project-saved-views";
import { PROJECT_SUMMARY_COLUMN_IDS } from "../lib/project-summary-columns";

export type ProjectColumnPreferencesController = {
  columnOrder: string[];
  columnWidths: Record<string, number>;
  leadingColumnWidth: number;
  setColumnOrder: (next: (current: string[]) => string[]) => void;
  setColumnWidth: (columnId: string, widthPx: number) => void;
  setLeadingColumnWidth: (widthPx: number) => void;
  setVisibleColumnIds: Dispatch<SetStateAction<Set<string>>>;
  visibleColumnIds: Set<string>;
};

export function useProjectColumnPreferences(
  preferences: ProjectColumnPreferences,
  remember: (next: ProjectColumnPreferences) => void
): ProjectColumnPreferencesController {
  const setPreferences = useRememberedSetter(preferences, remember);

  const visibleColumnIds = useMemo(
    () =>
      new Set(
        PROJECT_SUMMARY_COLUMN_IDS.filter(
          (id) => !preferences.hiddenColumnIds.includes(id)
        )
      ),
    [preferences.hiddenColumnIds]
  );

  const setVisibleColumnIds = useCallback<
    Dispatch<SetStateAction<Set<string>>>
  >(
    (action) => {
      setPreferences((current) => {
        const currentVisible = new Set(
          PROJECT_SUMMARY_COLUMN_IDS.filter(
            (id) => !current.hiddenColumnIds.includes(id)
          )
        );
        const next =
          typeof action === "function" ? action(currentVisible) : action;
        return { ...current, hiddenColumnIds: hiddenColumnIdsFor(next) };
      });
    },
    [setPreferences]
  );

  const columnOrder = useMemo(
    () =>
      withMissingColumnsAtCanonicalSlots(
        PROJECT_SUMMARY_COLUMN_IDS,
        preferences.columnOrder
      ),
    [preferences.columnOrder]
  );

  const setColumnOrder = useCallback(
    (next: (current: string[]) => string[]) => {
      setPreferences((current) => ({
        ...current,
        columnOrder: next(
          withMissingColumnsAtCanonicalSlots(
            PROJECT_SUMMARY_COLUMN_IDS,
            current.columnOrder
          )
        ),
      }));
    },
    [setPreferences]
  );

  const setColumnWidth = useCallback(
    (columnId: string, widthPx: number) => {
      setPreferences((current) => ({
        ...current,
        columnWidths: { ...current.columnWidths, [columnId]: widthPx },
      }));
    },
    [setPreferences]
  );

  const setLeadingColumnWidth = useCallback(
    (widthPx: number) => {
      setPreferences((current) => ({
        ...current,
        leadingColumnWidth: widthPx,
      }));
    },
    [setPreferences]
  );

  return {
    columnOrder,
    columnWidths: preferences.columnWidths,
    leadingColumnWidth: preferences.leadingColumnWidth,
    setColumnOrder,
    setColumnWidth,
    setLeadingColumnWidth,
    setVisibleColumnIds,
    visibleColumnIds,
  };
}

export type ProjectSavedViewsController = {
  activeViewId: string | null;
  applyView: (viewId: string) => void;
  saveCurrentView: (name: string) => void;
  views: readonly TableToolbarSavedView[];
};

export function useProjectSavedViews(options: {
  captureViewState: () => ProjectViewState;
  collection: SavedViewCollection<ProjectViewState>;
  remember: (next: SavedViewCollection<ProjectViewState>) => void;
  applySelection: (
    collection: SavedViewCollection<ProjectViewState>,
    arrangement: ProjectViewState | null
  ) => void;
}): ProjectSavedViewsController {
  const { applySelection, captureViewState, collection } = options;
  const setCollection = useRememberedSetter(collection, options.remember);
  const { createView } = useSavedViewActions(collection, setCollection);

  const views = useMemo<readonly TableToolbarSavedView[]>(
    () =>
      collection.views.map((view) => ({
        id: view.id,
        name: view.name,
        scope: "personal" as const,
      })),
    [collection.views]
  );

  const saveCurrentView = useCallback(
    (name: string) => {
      createView(name, captureViewState());
    },
    [captureViewState, createView]
  );

  const applyView = useCallback(
    (viewId: string) => {
      const selection = selectSavedView(collection, viewId);
      applySelection(selection.collection, selection.arrangement);
    },
    [applySelection, collection]
  );

  return {
    activeViewId: collection.activeViewId,
    applyView,
    saveCurrentView,
    views,
  };
}

export function projectColumnsForViewState(
  current: ProjectColumnPreferences,
  state: ProjectViewState
): ProjectColumnPreferences {
  return {
    columnOrder: [...state.columnOrder],
    columnWidths: { ...current.columnWidths, ...state.columnWidths },
    hiddenColumnIds: hiddenColumnIdsFor(new Set(state.visibleColumnIds)),
    leadingColumnWidth: state.leadingColumnWidth,
  };
}

function hiddenColumnIdsFor(visible: ReadonlySet<string>): string[] {
  return PROJECT_SUMMARY_COLUMN_IDS.filter((id) => !visible.has(id));
}
