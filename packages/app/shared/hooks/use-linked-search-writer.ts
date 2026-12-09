"use client";

import {
  currentSearchForPath,
  recordPendingPush,
  recordPendingSearch,
  retainPendingSearchWrites,
  settlePendingSearch,
  subscribePendingSearch,
} from "@repo/app/shared/lib/pending-search-writes";
import { useNoNavigationEpoch } from "@repo/navigation/inert-navigation";
import { useNavigationAdapterOptional } from "@repo/navigation/provider";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

export function useLinkedSearchWriter(
  path: string,
  snapshot: Pick<URLSearchParams, "toString">,
  replace: (href: string, options?: { scroll?: boolean }) => void
) {
  const snapshotSearch = snapshot.toString();
  const adapter = useNavigationAdapterOptional();
  const readEpoch = adapter?.useNavigationEpoch ?? useNoNavigationEpoch;
  const epoch = readEpoch();
  const latest = useRef({ path, epoch, snapshotSearch });
  const subscribe = useCallback(
    (listener: () => void) => subscribePendingSearch(path, listener),
    [path]
  );
  const search = useSyncExternalStore(
    subscribe,
    () => currentSearchForPath(path, snapshotSearch, epoch),
    () => snapshotSearch
  );

  useEffect(() => {
    latest.current = { path, epoch, snapshotSearch };
    settlePendingSearch(path, snapshotSearch, epoch);
  }, [path, epoch, snapshotSearch]);
  useEffect(() => retainPendingSearchWrites(path), [path]);

  const readLatest = useCallback(
    () =>
      new URLSearchParams(
        currentSearchForPath(
          latest.current.path,
          latest.current.snapshotSearch,
          latest.current.epoch
        )
      ),
    []
  );
  const replaceSearch = useCallback(
    (next: URLSearchParams | string) => {
      if (!isNavigationLocationCurrent(adapter)) {
        return;
      }
      const query = next.toString();
      recordPendingSearch(
        latest.current.path,
        latest.current.snapshotSearch,
        latest.current.epoch,
        query
      );
      replace(`${latest.current.path}${query ? `?${query}` : ""}`, {
        scroll: false,
      });
    },
    [adapter, replace]
  );
  const pushSearch = useCallback(
    (
      next: URLSearchParams | string,
      navigate: (href: string, options?: { scroll?: boolean }) => void
    ) => {
      if (!isNavigationLocationCurrent(adapter)) {
        return;
      }
      const query = next.toString();
      recordPendingPush(
        latest.current.path,
        latest.current.snapshotSearch,
        latest.current.epoch,
        query
      );
      navigate(`${latest.current.path}${query ? `?${query}` : ""}`, {
        scroll: false,
      });
    },
    [adapter]
  );
  return {
    pushSearch,
    readLatest,
    replaceSearch,
    search,
  };
}

function isNavigationLocationCurrent(
  adapter: ReturnType<typeof useNavigationAdapterOptional>
): boolean {
  return adapter?.isLocationCurrent?.() ?? true;
}
