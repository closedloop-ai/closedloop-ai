"use client";

import { toast } from "@repo/design-system/components/ui/sonner";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { usePersistedSavedViews } from "../../shared/hooks/use-persisted-saved-views";
import type { BranchFilters } from "../lib/branch-row";
import {
  type BranchAppliedArrangement,
  type BranchViewArrangement,
  branchArrangementsEqual,
  DEFAULT_BRANCH_ARRANGEMENT,
  mergeBranchArrangement,
  parseBranchSavedViews,
} from "../lib/branch-saved-views";

export type BranchViewSnapshot = BranchViewArrangement & { pageSize: number };

export type BranchViewApply = {
  applyArrangement: (arrangement: BranchAppliedArrangement) => void;
  applyFilters: (filters: BranchFilters, appliedPageSize?: number) => void;
};

const parse = parseBranchSavedViews;

export function useBranchSavedViews(
  store: BranchSavedViewsStore,
  snapshot: BranchViewSnapshot,
  apply: BranchViewApply
) {
  const {
    approved,
    views,
    activeViewId,
    createView,
    renameView,
    deleteView,
    updateView,
    selectView,
    restored,
    restoredKey,
    adoptionCount,
    appliedAdoptionCount,
    isArrangementSettled,
    markAdoptionApplied,
    markArrangementSettled,
  } = store;

  const { applyArrangement, applyFilters } = apply;

  const applyArrangementAndFilters = useCallback(
    (arrangement: BranchViewArrangement, restatePageSize: boolean) => {
      const normalized = normalizeArrangement(arrangement, approved);
      applyArrangement(normalized);
      if (restatePageSize) {
        applyFilters(normalized.filters, normalized.pageSize);
        return;
      }
      applyFilters(normalized.filters);
    },
    [applyArrangement, applyFilters, approved]
  );

  const settledKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!restored) {
      return;
    }
    if (settledKeyRef.current === restoredKey) {
      return;
    }
    settledKeyRef.current = restoredKey;
    markArrangementSettled(restoredKey);
  }, [restored, restoredKey, markArrangementSettled]);

  useEffect(() => {
    if (adoptionCount === appliedAdoptionCount) {
      return;
    }
    markAdoptionApplied(adoptionCount);
  }, [adoptionCount, appliedAdoptionCount, markAdoptionApplied]);
  const handleCreateView = useCallback(
    (name: string) =>
      createView(name, normalizeArrangement(snapshot, approved)),
    [createView, snapshot, approved]
  );

  const handleSelectView = useCallback(
    (id: string | null) => {
      const arrangement = selectView(id);
      applyArrangementAndFilters(
        arrangement ?? DEFAULT_BRANCH_ARRANGEMENT,
        true
      );
    },
    [selectView, applyArrangementAndFilters]
  );

  const handleDeleteView = useCallback(
    (id: string) => {
      const wasActive = id === activeViewId;
      deleteView(id);
      if (wasActive) {
        applyArrangementAndFilters(DEFAULT_BRANCH_ARRANGEMENT, true);
      }
    },
    [deleteView, activeViewId, applyArrangementAndFilters]
  );

  const handleUpdateView = useCallback(
    (id: string) => {
      const live = normalizeArrangement(snapshot, approved);
      const stored = views.find((view) => view.id === id);
      updateView(
        id,
        stored ? mergeBranchArrangement(stored.arrangement, live) : live
      );
    },
    [updateView, views, snapshot, approved]
  );

  const activeView = views.find((view) => view.id === activeViewId) ?? null;
  const modified = activeView
    ? !branchArrangementsEqual(
        normalizeArrangement(activeView.arrangement, approved),
        normalizeArrangement(snapshot, approved)
      )
    : false;

  return {
    views,
    activeViewId,
    modified,
    isArrangementSettled,
    onSelectView: handleSelectView,
    onCreateView: handleCreateView,
    onUpdateView: handleUpdateView,
    onRenameView: renameView,
    onDeleteView: handleDeleteView,
  };
}

export function useBranchSavedViewsStore(
  persistKey: string | undefined,
  approved = false
) {
  const { isLoaded, userId, orgId } = useOptionalAuthSnapshot();
  const scopedKey = scopeSavedViewsKey(
    approved && persistKey ? `${persistKey}:approved` : persistKey,
    isLoaded,
    userId,
    orgId
  );
  const collection = usePersistedSavedViews<BranchViewArrangement>({
    persistKey: scopedKey,
    keyPrefix: "branches:saved-views:",
    parse,
    onPersistError: notifySavedViewPersistFailed,
  });
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [appliedAdoptionCount, setAppliedAdoptionCount] = useState(0);
  return {
    ...collection,
    appliedAdoptionCount,
    approved,
    isArrangementSettled:
      collection.restored &&
      settledKey === collection.restoredKey &&
      appliedAdoptionCount === collection.adoptionCount,
    markAdoptionApplied: setAppliedAdoptionCount,
    markArrangementSettled: setSettledKey,
  };
}

export type BranchSavedViewsStore = ReturnType<typeof useBranchSavedViewsStore>;

function normalizeArrangement(
  arrangement: BranchViewArrangement | BranchViewSnapshot,
  approved: boolean
): BranchViewArrangement {
  if (!approved) {
    return { ...arrangement };
  }
  return {
    ...arrangement,
    filters: { ...arrangement.filters, sessionPresence: [] },
  };
}

export function scopeSavedViewsKey(
  baseKey: string | undefined,
  isLoaded: boolean,
  userId: string | null,
  orgId: string | null
): string | undefined {
  if (!(baseKey && isLoaded)) {
    return;
  }
  return `${orgId ?? "no-org"}:${userId ?? "anon"}:${baseKey}`;
}

function notifySavedViewPersistFailed() {
  toast.error("Couldn't save your view — storage is full or unavailable.");
}
