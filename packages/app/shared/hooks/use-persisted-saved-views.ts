"use client";

import {
  emptySavedViewCollection,
  type SavedViewCollection,
} from "@repo/design-system/lib/table-saved-views";
import { useEffect, useRef, useState } from "react";
import {
  decodeStoredJson,
  readStoredJson,
  subscribeToStorageKey,
} from "./subscribe-to-storage-key";
import { useSavedViewActions } from "./use-saved-view-actions";

export type PersistedSavedViewsConfig<TArrangement> = {
  persistKey?: string;
  keyPrefix: string;
  parse: (raw: unknown) => SavedViewCollection<TArrangement> | null;
  onPersistError?: () => void;
};

export function usePersistedSavedViews<TArrangement>(
  config: PersistedSavedViewsConfig<TArrangement>
) {
  const { persistKey, keyPrefix, parse, onPersistError } = config;

  const [collection, setCollection] = useState<
    SavedViewCollection<TArrangement>
  >(() => emptySavedViewCollection<TArrangement>());
  const lastPersistedRef =
    useRef<SavedViewCollection<TArrangement>>(collection);
  const collectionRef = useRef<SavedViewCollection<TArrangement>>(collection);
  collectionRef.current = collection;
  const onPersistErrorRef = useRef(onPersistError);
  onPersistErrorRef.current = onPersistError;
  const parseRef = useRef(parse);
  parseRef.current = parse;
  const [adoptionCount, setAdoptionCount] = useState(0);
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const fullKey =
    persistKey === undefined ? undefined : `${keyPrefix}${persistKey}`;
  const restored = restoredKey === (fullKey ?? null);

  useEffect(() => {
    if (restored) {
      return;
    }
    const restoredCollection = persistKey
      ? (readStoredJson(`${keyPrefix}${persistKey}`, parse) ??
        emptySavedViewCollection<TArrangement>())
      : emptySavedViewCollection<TArrangement>();
    lastPersistedRef.current = restoredCollection;
    setCollection(restoredCollection);
    setRestoredKey(fullKey ?? null);
  }, [persistKey, keyPrefix, parse, restored, fullKey]);

  useEffect(() => {
    if (!(persistKey && restored) || typeof localStorage === "undefined") {
      return;
    }
    if (collection === lastPersistedRef.current) {
      return;
    }
    try {
      localStorage.setItem(
        `${keyPrefix}${persistKey}`,
        JSON.stringify(collection)
      );
      lastPersistedRef.current = collection;
    } catch {
      setCollection(lastPersistedRef.current);
      onPersistErrorRef.current?.();
    }
  }, [persistKey, keyPrefix, restored, collection]);

  useEffect(() => {
    if (!(persistKey && restored && fullKey)) {
      return;
    }
    return subscribeToStorageKey(fullKey, (event) => {
      if (collectionRef.current !== lastPersistedRef.current) {
        return;
      }
      const adopted = decodeStoredJson(event.newValue, parseRef.current);
      if (!adopted) {
        return;
      }
      lastPersistedRef.current = adopted;
      setCollection(adopted);
      setAdoptionCount((count) => count + 1);
    });
  }, [persistKey, restored, fullKey]);

  const { createView, deleteView, renameView, selectView, updateView } =
    useSavedViewActions(collection, setCollection);

  return {
    views: collection.views,
    activeViewId: collection.activeViewId,
    createView,
    renameView,
    deleteView,
    updateView,
    selectView,
    restored,
    restoredKey,
    adoptionCount,
  };
}
