
export type SavedView<TArrangement> = {
  id: string;
  name: string;
  arrangement: TArrangement;
};

export type SavedViewCollection<TArrangement> = {
  views: SavedView<TArrangement>[];
  activeViewId: string | null;
};

export function emptySavedViewCollection<
  TArrangement,
>(): SavedViewCollection<TArrangement> {
  return { views: [], activeViewId: null };
}

export function createSavedViewId(): string {
  const cryptoRef = globalThis.crypto;
  if (cryptoRef && typeof cryptoRef.randomUUID === "function") {
    return cryptoRef.randomUUID();
  }
  return `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeSavedViewName(rawName: string): string | null {
  const trimmed = rawName.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function addSavedView<TArrangement>(
  collection: SavedViewCollection<TArrangement>,
  rawName: string,
  arrangement: TArrangement
): SavedViewCollection<TArrangement> {
  const name = normalizeSavedViewName(rawName);
  if (name === null) {
    return collection;
  }
  const view: SavedView<TArrangement> = {
    id: createSavedViewId(),
    name,
    arrangement,
  };
  return {
    views: [...collection.views, view],
    activeViewId: view.id,
  };
}

export function renameSavedView<TArrangement>(
  collection: SavedViewCollection<TArrangement>,
  id: string,
  rawName: string
): SavedViewCollection<TArrangement> {
  const name = normalizeSavedViewName(rawName);
  if (name === null || !collection.views.some((view) => view.id === id)) {
    return collection;
  }
  return {
    ...collection,
    views: collection.views.map((view) =>
      view.id === id ? { ...view, name } : view
    ),
  };
}

export function deleteSavedView<TArrangement>(
  collection: SavedViewCollection<TArrangement>,
  id: string
): SavedViewCollection<TArrangement> {
  if (!collection.views.some((view) => view.id === id)) {
    return collection;
  }
  return {
    views: collection.views.filter((view) => view.id !== id),
    activeViewId: collection.activeViewId === id ? null : collection.activeViewId,
  };
}

export function updateSavedView<TArrangement>(
  collection: SavedViewCollection<TArrangement>,
  id: string,
  arrangement: TArrangement
): SavedViewCollection<TArrangement> {
  if (!collection.views.some((view) => view.id === id)) {
    return collection;
  }
  return {
    ...collection,
    views: collection.views.map((view) =>
      view.id === id ? { ...view, arrangement } : view
    ),
  };
}

export function setActiveSavedView<TArrangement>(
  collection: SavedViewCollection<TArrangement>,
  id: string | null
): SavedViewCollection<TArrangement> {
  if (id !== null && !collection.views.some((view) => view.id === id)) {
    return { ...collection, activeViewId: null };
  }
  return { ...collection, activeViewId: id };
}

export function activeSavedView<TArrangement>(
  collection: SavedViewCollection<TArrangement>
): SavedView<TArrangement> | null {
  if (collection.activeViewId === null) {
    return null;
  }
  return (
    collection.views.find((view) => view.id === collection.activeViewId) ?? null
  );
}
