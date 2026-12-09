import { agentSessionAlwaysConvergePrefixes } from "@repo/app/agents/hooks/agent-session-cache-convergence";
import { useLiveQueryBridge } from "@repo/app/shared/hooks/use-live-query-bridge";
import { isQueryKeyPrefixOf } from "@repo/app/shared/query/list-cache-convergence";
import {
  notifyManager,
  type Query,
  type QueryClient,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import {
  deliveredSessions,
  pendingSessions,
} from "../components/sessions/cloud-sync-pending-sessions";
import {
  type CloudSyncProgress,
  useCloudSyncProgress,
} from "../hooks/use-cloud-sync-progress";

export function CloudSessionsSyncBridge() {
  const queryClient = useQueryClient();
  const observed = useSessionsReadsObserved(queryClient);
  const progress = useCloudSyncProgress(observed);
  const signal = syncMovementSignal(progress);
  const emitRef = useRef<((movement: SyncLaneMovement) => void) | null>(null);
  const lastSignalRef = useRef<string | null>(null);

  const subscribe = useCallback(
    (onMovement: (movement: SyncLaneMovement) => void) => {
      emitRef.current = onMovement;
      return () => {
        emitRef.current = null;
      };
    },
    []
  );

  useLiveQueryBridge<SyncLaneMovement>({
    subscribe,
    getChangeId: () => undefined,
    flush: () => {
      for (const queryKey of agentSessionAlwaysConvergePrefixes()) {
        queryClient.invalidateQueries({ queryKey }).catch(() => undefined);
      }
    },
  });

  useEffect(() => {
    if (signal === null) {
      lastSignalRef.current = null;
      return;
    }
    const previous = lastSignalRef.current;
    lastSignalRef.current = signal;
    if (previous === null || previous === signal) {
      return;
    }
    emitRef.current?.({});
  }, [signal]);

  return null;
}

type SyncLaneMovement = Record<string, never>;

function useSessionsReadsObserved(queryClient: QueryClient): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      queryClient
        .getQueryCache()
        .subscribe(notifyManager.batchCalls(onStoreChange)),
    [queryClient]
  );
  const getSnapshot = useCallback(
    () =>
      queryClient
        .getQueryCache()
        .getAll()
        .some(
          (query) => query.getObserversCount() > 0 && isSessionsListQuery(query)
        ),
    [queryClient]
  );
  return useSyncExternalStore(subscribe, getSnapshot);
}

function isSessionsListQuery(query: Query): boolean {
  return agentSessionAlwaysConvergePrefixes().some((prefix) =>
    isQueryKeyPrefixOf(prefix, query.queryKey)
  );
}

const UNMEASURED_DELIVERED = "-";

function syncMovementSignal(progress: CloudSyncProgress | null): string | null {
  const pending = pendingSessions(progress);
  if (progress === null || pending === null) {
    return null;
  }
  const delivered = deliveredSessions(progress) ?? UNMEASURED_DELIVERED;
  return `${pending}:${progress.backfilling}:${progress.caughtUp}:${delivered}`;
}
