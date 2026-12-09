"use client";

import type { AgentSessionListResponse } from "@repo/api/src/types/agent-session";
import {
  NavigationCountStatus,
  type NavigationDestinationCount,
  pendingNavigationCount,
  toNavigationCount,
  unavailableNavigationCount,
} from "@repo/api/src/types/navigation-view-model";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { timestampMs } from "@repo/lib/sessions/agent-session-projection-utils";
import { useCallback, useEffect } from "react";
import { useAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { useLocalStorageState } from "../../shared/hooks/use-local-storage-state";
import { navigationCountNounFor } from "../../shell/v2/lib/navigation-section-model";
import { agentsLastVisitedKey } from "../lib/agents-activity-storage-key";
import { AGENTS_NAV_COUNT_NOUN } from "../lib/agents-nav-count";
import { useAgentSessions } from "./use-agent-sessions";

const ACTIVITY_COUNT_PAGE_LIMIT = 1;

const ACTIVITY_COUNT_REFETCH_INTERVAL_MS = 5 * 60_000;

type AgentsNavActivityParams = {
  isActive: boolean;
  offered?: boolean;
};

export type AgentsNavActivity = {
  count: NavigationDestinationCount | undefined;
  label: string;
  markVisited: () => void;
};

export function useAgentsNavActivity({
  isActive,
  offered = true,
}: AgentsNavActivityParams): AgentsNavActivity {
  const { orgId } = useAuthSnapshot();
  const [lastVisitedAt, setLastVisitedAt] = useLocalStorageState<string | null>(
    agentsLastVisitedKey(orgId),
    null,
    usableVisitMarker
  );
  const enabled = offered && Boolean(lastVisitedAt) && !isActive;

  const { data, isError } = useAgentSessions(
    {
      statuses: [SESSION_STATUS.INACTIVE],
      completedAfter: lastVisitedAt ?? undefined,
      limit: ACTIVITY_COUNT_PAGE_LIMIT,
      countOnly: true,
    },
    {
      enabled,
      staleTime: 60_000,
      refetchInterval: ACTIVITY_COUNT_REFETCH_INTERVAL_MS,
    }
  );

  const markVisited = useCallback(() => {
    setLastVisitedAt(new Date().toISOString());
  }, [setLastVisitedAt]);

  useEffect(() => {
    if (isActive) {
      markVisited();
    }
  }, [isActive, markVisited]);

  const count = enabled ? activityCount(data, isError) : undefined;
  const settled =
    count?.status === NavigationCountStatus.Ready ? count.value : 0;

  return {
    count,
    label: `${settled} ${navigationCountNounFor(settled, AGENTS_NAV_COUNT_NOUN)}`,
    markVisited,
  };
}

function activityCount(
  data: AgentSessionListResponse | undefined,
  isError: boolean
): NavigationDestinationCount {
  if (data !== undefined) {
    return toNavigationCount(data.total);
  }
  return isError ? unavailableNavigationCount() : pendingNavigationCount();
}

function usableVisitMarker(
  value: unknown,
  fallback: string | null
): string | null {
  if (typeof value !== "string") {
    return fallback;
  }
  const parsed = timestampMs(value);
  if (parsed === undefined) {
    return fallback;
  }
  const asInstant = new Date(parsed);
  if (Number.isNaN(asInstant.getTime())) {
    return fallback;
  }
  return asInstant.toISOString() === value ? value : fallback;
}
