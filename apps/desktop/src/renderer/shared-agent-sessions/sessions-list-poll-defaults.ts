import {
  agentSessionKeys,
  isSessionsOutsideWindowProbeKey,
} from "@repo/app/agents/hooks/agent-session-keys";
import type { Query, QueryClient } from "@tanstack/react-query";
import {
  createServiceTimeTracker,
  nextPollIntervalMs,
  type ServiceTimeTracker,
} from "./sessions-poll-service-time";

export const DESKTOP_SESSIONS_LIST_REFETCH_INTERVAL_MS = 2000;

export const DESKTOP_SESSIONS_LIST_MAX_REFETCH_INTERVAL_MS = 30_000;

export const DESKTOP_SESSIONS_DETAIL_REFETCH_INTERVAL_MS = 5000;

export const DESKTOP_SESSIONS_HIDDEN_REFETCH_INTERVAL_MS = 60_000;

export function applyDesktopSessionsListPollDefaults(
  client: QueryClient
): void {
  const tracker = createServiceTimeTracker();
  observeSessionsReadServiceTime(client, tracker);
  const listInterval = slowedWhenHidden(() =>
    nextPollIntervalMs({
      observedServiceMs: tracker.observedMs(),
      floorMs: DESKTOP_SESSIONS_LIST_REFETCH_INTERVAL_MS,
      ceilingMs: DESKTOP_SESSIONS_LIST_MAX_REFETCH_INTERVAL_MS,
    })
  );

  client.setQueryDefaults(agentSessionKeys.lists(), {
    refetchInterval: (query) =>
      isSessionsOutsideWindowProbeKey(query.queryKey)
        ? DESKTOP_SESSIONS_HIDDEN_REFETCH_INTERVAL_MS
        : listInterval(),
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
  });
  client.setQueryDefaults(agentSessionKeys.pageDataRoot(), {
    refetchInterval: listInterval,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
  });
  client.setQueryDefaults(agentSessionKeys.details(), {
    refetchInterval: slowedWhenHidden(
      () => DESKTOP_SESSIONS_DETAIL_REFETCH_INTERVAL_MS
    ),
    refetchIntervalInBackground: true,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}

function hasKeyPrefix(
  key: readonly unknown[],
  prefix: readonly unknown[]
): boolean {
  return (
    key.length >= prefix.length &&
    prefix.every((part, index) => Object.is(key[index], part))
  );
}

function isServiceTimedSessionsQuery(query: Query): boolean {
  const key = query.queryKey;
  if (isSessionsOutsideWindowProbeKey(key)) {
    return false;
  }
  return (
    hasKeyPrefix(key, agentSessionKeys.lists()) ||
    hasKeyPrefix(key, agentSessionKeys.pageDataRoot())
  );
}

function observeSessionsReadServiceTime(
  client: QueryClient,
  tracker: ServiceTimeTracker
): void {
  const pending = new Map<string, number>();
  client.getQueryCache().subscribe((event) => {
    if (!isServiceTimedSessionsQuery(event.query)) {
      return;
    }
    const hash = event.query.queryHash;
    if (event.type === "removed") {
      pending.delete(hash);
      return;
    }
    if (event.type !== "updated") {
      return;
    }
    const action = event.action.type;
    if (action === "fetch") {
      pending.set(hash, Date.now());
      return;
    }
    if (action !== "success" && action !== "error") {
      return;
    }
    const startedAt = pending.get(hash);
    pending.delete(hash);
    if (startedAt !== undefined) {
      tracker.record(Date.now() - startedAt);
    }
  });
}

function slowedWhenHidden(visibleIntervalMs: () => number): () => number {
  return () =>
    isRendererHidden()
      ? DESKTOP_SESSIONS_HIDDEN_REFETCH_INTERVAL_MS
      : visibleIntervalMs();
}

function isRendererHidden(): boolean {
  return (
    globalThis.document !== undefined && globalThis.document.hidden === true
  );
}
