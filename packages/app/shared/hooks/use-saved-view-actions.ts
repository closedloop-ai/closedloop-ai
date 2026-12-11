"use client";

import {
  addSavedView,
  deleteSavedView,
  renameSavedView,
  type SavedViewCollection,
  setActiveSavedView,
  updateSavedView,
} from "@repo/design-system/lib/table-saved-views";
import { type Dispatch, type SetStateAction, useCallback } from "react";

export function selectSavedView<TArrangement>(
  collection: SavedViewCollection<TArrangement>,
  id: string | null
): {
  readonly arrangement: TArrangement | null;
  readonly collection: SavedViewCollection<TArrangement>;
} {
  const target =
    id === null ? null : collection.views.find((view) => view.id === id);
  return {
    arrangement: target ? target.arrangement : null,
    collection: setActiveSavedView(collection, id),
  };
}

export function useSavedViewActions<TArrangement>(
  collection: SavedViewCollection<TArrangement>,
  setCollection: Dispatch<SetStateAction<SavedViewCollection<TArrangement>>>
) {
  const createView = useCallback(
    (name: string, arrangement: TArrangement) => {
      setCollection((prev) => addSavedView(prev, name, arrangement));
    },
    [setCollection]
  );

  const renameView = useCallback(
    (id: string, name: string) => {
      setCollection((prev) => renameSavedView(prev, id, name));
    },
    [setCollection]
  );

  const deleteView = useCallback(
    (id: string) => {
      setCollection((prev) => deleteSavedView(prev, id));
    },
    [setCollection]
  );

  const updateView = useCallback(
    (id: string, arrangement: TArrangement) => {
      setCollection((prev) => updateSavedView(prev, id, arrangement));
    },
    [setCollection]
  );

  const selectView = useCallback(
    (id: string | null): TArrangement | null => {
      setCollection((prev) => selectSavedView(prev, id).collection);
      return selectSavedView(collection, id).arrangement;
    },
    [collection, setCollection]
  );

  return { createView, deleteView, renameView, selectView, updateView };
}
