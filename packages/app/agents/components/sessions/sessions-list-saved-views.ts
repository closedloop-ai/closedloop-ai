"use client";

import type { TableSavedView } from "@repo/design-system/components/ui/table-toolbar-model";
import { useFeatureFlagEnabledOptional } from "../../../shared/feature-flags/use-feature-flag-enabled";
import { SESSIONS_SAVED_VIEW_HIDDEN_CARDS_AXIS_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import type { SessionsListViewState } from "./sessions-list-view-state";

export type SessionsSavedView = TableSavedView & {
  value: SessionsListViewState;
};

export type SessionsSavedViewsController = {
  activeViewId: string | null;
  views: readonly SessionsSavedView[];
  onApply?: (viewId: string) => void;
  onSave: (name: string, value: SessionsListViewState) => Promise<void> | void;
};

export function sessionsSavedViewOptions(
  controller: SessionsSavedViewsController
): TableSavedView[] {
  return controller.views.map(({ id, name, scope }) => ({ id, name, scope }));
}

export function sessionsSavedViewValue(
  controller: SessionsSavedViewsController,
  viewId: string
): SessionsListViewState | undefined {
  const value = savedViewState(controller, viewId);
  if (!value) {
    return;
  }
  const stored = value.hiddenSummaryCardIds;
  return savedViewPatch(
    value,
    stored === undefined ? undefined : new Set(stored)
  );
}

export function legacySessionsSavedViewValue(
  controller: SessionsSavedViewsController,
  viewId: string
): SessionsListViewState | undefined {
  const value = savedViewState(controller, viewId);
  if (!value) {
    return;
  }
  return savedViewPatch(value, new Set(value.hiddenSummaryCardIds));
}

export function useSessionsSavedViewApplyHandler(
  controller: SessionsSavedViewsController | undefined,
  onApplyValue: (value: SessionsListViewState) => void
): (viewId: string) => void {
  const hiddenCardsAxisEnabled = useFeatureFlagEnabledOptional(
    SESSIONS_SAVED_VIEW_HIDDEN_CARDS_AXIS_FEATURE_FLAG_KEY
  );
  const savedViewValue = hiddenCardsAxisEnabled
    ? sessionsSavedViewValue
    : legacySessionsSavedViewValue;
  return (viewId) => {
    if (!controller) {
      return;
    }
    const value = savedViewValue(controller, viewId);
    if (!value) {
      return;
    }
    onApplyValue(value);
    controller.onApply?.(viewId);
  };
}

function savedViewState(
  controller: SessionsSavedViewsController,
  viewId: string
): SessionsListViewState | undefined {
  return controller.views.find((view) => view.id === viewId)?.value;
}

function savedViewPatch(
  value: SessionsListViewState,
  hiddenSummaryCardIds: ReadonlySet<string> | undefined
): SessionsListViewState {
  return {
    ...value,
    customFieldFilters: new Map(value.customFieldFilters),
    hiddenSummaryCardIds,
    page: 0,
    search: "",
    visibleColumnIds: new Set(value.visibleColumnIds),
  };
}
