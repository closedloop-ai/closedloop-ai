"use client";

import type { BranchListStatusOrderingResponse } from "@repo/api/src/types/branch-list-contract";
import { useEffect, useState } from "react";
import type { BranchesDataSource } from "../data-source/branches-data-source";

export const SERVED_STATUS_ORDERING_RETRY_CACHE_TTL_MS = 5000;
export const SERVED_STATUS_ORDERING_CACHE_MAX_ENTRIES = 32;
export const SERVED_STATUS_ORDERING_RENEW_MS = 4 * 60 * 1000;

type ServedStatusOrderingState =
  | {
      status: "idle";
      key: string | null;
      statusOrdering: null;
    }
  | {
      status: "pending";
      key: string;
      statusOrdering: null;
    }
  | {
      status: "ready";
      key: string;
      statusOrdering: string | null;
      answered: boolean;
      refreshedAt: number;
    };

type CachedServedStatusOrdering = {
  promise: Promise<ServedStatusOrderingRead>;
  reusableResponse: ServedStatusOrderingRead | null;
  settledAt: number | null;
};

type ServedStatusOrderingRead = {
  response: BranchListStatusOrderingResponse | null;
  refreshedAt: number;
};

type ServedStatusOrderingReadOptions = {
  forceRefresh?: boolean;
};

const servedStatusOrderingCache = new Map<string, CachedServedStatusOrdering>();

export function useServedStatusOrdering(
  dataSource: BranchesDataSource | null,
  key: string
): ServedStatusOrderingState {
  const reusableOrdering = dataSource?.listStatusOrdering
    ? reusableServedStatusOrderingState(key, Date.now())
    : null;
  const [ordering, setOrdering] = useState<ServedStatusOrderingState>({
    status: "idle",
    key: null,
    statusOrdering: null,
  });
  useEffect(() => {
    if (!dataSource?.listStatusOrdering) {
      setOrdering({ status: "idle", key: null, statusOrdering: null });
      return;
    }
    const reusable = reusableServedStatusOrderingState(key, Date.now());
    if (reusable) {
      setOrdering((current) => adoptServedOrdering(current, reusable));
      return;
    }
    let canceled = false;
    setOrdering((current) =>
      current.status === "ready" && current.key === key
        ? current
        : { status: "pending", key, statusOrdering: null }
    );
    readServedStatusOrdering(dataSource, key).then(
      (read) => {
        if (canceled) {
          return;
        }
        setOrdering((current) => readyOrderingState(current, key, read));
      },
      () => {
        if (!canceled) {
          setOrdering((current) => readyOrderingState(current, key, null));
        }
      }
    );
    return () => {
      canceled = true;
    };
  }, [dataSource, key]);
  useEffect(() => {
    if (
      !dataSource?.listStatusOrdering ||
      ordering.status !== "ready" ||
      ordering.key !== key
    ) {
      return;
    }
    const refreshAfterMs = ordering.answered
      ? SERVED_STATUS_ORDERING_RENEW_MS
      : SERVED_STATUS_ORDERING_RETRY_CACHE_TTL_MS;
    const delay = Math.max(
      0,
      refreshAfterMs - (Date.now() - ordering.refreshedAt)
    );
    let canceled = false;
    const timeout = setTimeout(() => {
      readServedStatusOrdering(dataSource, key, { forceRefresh: true }).then(
        (read) => {
          if (canceled) {
            return;
          }
          setOrdering((current) => readyOrderingState(current, key, read));
        },
        () => {
          if (!canceled) {
            setOrdering((current) => readyOrderingState(current, key, null));
          }
        }
      );
    }, delay);
    return () => {
      canceled = true;
      clearTimeout(timeout);
    };
  }, [ordering, dataSource, key]);
  return ordering.key === key
    ? ordering
    : (reusableOrdering ?? {
        status: "pending",
        key,
        statusOrdering: null,
      });
}

function readServedStatusOrdering(
  dataSource: BranchesDataSource,
  key: string,
  options: ServedStatusOrderingReadOptions = {}
): Promise<ServedStatusOrderingRead> {
  const now = Date.now();
  pruneServedStatusOrderingCache(now);
  const cached = servedStatusOrderingCache.get(key);
  if (cached) {
    if (cached.settledAt === null) {
      return cached.promise;
    }
    const ageMs = now - cached.settledAt;
    const reusable = reusableServedStatusOrderingRead(cached, now);
    if (!options.forceRefresh && reusable) {
      return Promise.resolve(reusable);
    }
    if (
      !options.forceRefresh &&
      cached.reusableResponse === null &&
      ageMs <= SERVED_STATUS_ORDERING_RETRY_CACHE_TTL_MS
    ) {
      return cached.promise;
    }
  }

  const entry: CachedServedStatusOrdering = {
    promise: (dataSource.listStatusOrdering?.() ?? Promise.resolve(null)).then(
      (response) => ({ response, refreshedAt: Date.now() })
    ),
    reusableResponse: null,
    settledAt: null,
  };
  entry.promise.then(
    (read) => {
      entry.reusableResponse = read.response ? read : null;
      entry.settledAt = read.refreshedAt;
    },
    () => {
      entry.reusableResponse = null;
      entry.settledAt = Date.now();
    }
  );
  servedStatusOrderingCache.set(key, entry);
  evictOldestServedStatusOrderingEntries();
  return entry.promise;
}

function reusableServedStatusOrderingState(
  key: string,
  now: number
): ServedStatusOrderingState | null {
  const cached = servedStatusOrderingCache.get(key);
  if (!cached) {
    return null;
  }
  const reusable = reusableServedStatusOrderingRead(cached, now);
  return reusable
    ? {
        status: "ready",
        key,
        statusOrdering: servedStatusOrdering(reusable),
        answered: true,
        refreshedAt: reusable.refreshedAt,
      }
    : null;
}

function reusableServedStatusOrderingRead(
  cached: CachedServedStatusOrdering,
  now: number
): ServedStatusOrderingRead | null {
  if (cached.settledAt === null || !cached.reusableResponse) {
    return null;
  }
  return now - cached.settledAt < SERVED_STATUS_ORDERING_RENEW_MS
    ? cached.reusableResponse
    : null;
}

function pruneServedStatusOrderingCache(now: number): void {
  for (const [key, entry] of servedStatusOrderingCache) {
    const ttlMs = entry.reusableResponse
      ? SERVED_STATUS_ORDERING_RENEW_MS
      : SERVED_STATUS_ORDERING_RETRY_CACHE_TTL_MS;
    if (entry.settledAt !== null && now - entry.settledAt > ttlMs) {
      servedStatusOrderingCache.delete(key);
    }
  }
}

function evictOldestServedStatusOrderingEntries(): void {
  while (
    servedStatusOrderingCache.size > SERVED_STATUS_ORDERING_CACHE_MAX_ENTRIES
  ) {
    const oldestKey = servedStatusOrderingCache.keys().next().value;
    if (oldestKey === undefined) {
      return;
    }
    servedStatusOrderingCache.delete(oldestKey);
  }
}

function readyOrderingState(
  current: ServedStatusOrderingState,
  key: string,
  read: ServedStatusOrderingRead | null
): ServedStatusOrderingState {
  const held =
    current.status === "ready" && current.key === key
      ? current.statusOrdering
      : null;
  return {
    status: "ready",
    key,
    statusOrdering: read ? (servedStatusOrdering(read) ?? held) : held,
    answered: Boolean(read?.response),
    refreshedAt: read?.refreshedAt ?? Date.now(),
  };
}

function adoptServedOrdering(
  current: ServedStatusOrderingState,
  reusable: ServedStatusOrderingState
): ServedStatusOrderingState {
  if (
    reusable.status !== "ready" ||
    reusable.statusOrdering !== null ||
    current.status !== "ready" ||
    current.key !== reusable.key
  ) {
    return reusable;
  }
  return { ...reusable, statusOrdering: current.statusOrdering };
}

function servedStatusOrdering(read: ServedStatusOrderingRead): string | null {
  return read.response?.statusOrdering ?? null;
}
