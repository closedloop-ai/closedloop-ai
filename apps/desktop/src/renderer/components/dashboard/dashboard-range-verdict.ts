import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  InsightsScope,
  type UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import { useAgentSessions } from "@repo/app/agents/hooks/use-agent-sessions";
import { utilizationWindowSessionCount } from "@repo/app/insights/lib/dashboard-range-hides-sessions";
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

export type LocalWindowSessionVerdict = {
  windowSessionCount: number | null;
  hasSessionsOutsideWindow: boolean | null;
};

type SettleCheck = {
  key: string;
  windowSessionCount: number | null;
  allTimeSessionCount: number | null;
};

export function useLocalWindowSessionVerdict({
  enabled,
  period,
  readAllTime,
  sessionsTotal,
  utilization,
}: {
  enabled: boolean;
  period: string;
  readAllTime: () => Promise<UtilizationInsightsResponse>;
  sessionsTotal: number;
  utilization: Pick<
    UseQueryResult<UtilizationInsightsResponse>,
    "data" | "isPlaceholderData" | "refetch"
  >;
}): LocalWindowSessionVerdict {
  const cached = utilizationWindowSessionCount(
    utilization.data,
    utilization.isPlaceholderData
  );
  const key = `${period}:${sessionsTotal}`;
  const needsCheck = enabled && cached === 0;
  const [check, setCheck] = useState<SettleCheck | null>(null);
  const startedFor = useRef<string | null>(null);
  const readAllTimeRef = useRef(readAllTime);
  readAllTimeRef.current = readAllTime;
  const { refetch } = utilization;

  useEffect(() => {
    if (!needsCheck || startedFor.current === key) {
      return;
    }
    startedFor.current = key;
    let cancelled = false;
    settleWindowSessionCount(readAllTimeRef.current, refetch)
      .then((result) => {
        if (!cancelled) {
          setCheck({ key, ...result });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      startedFor.current = null;
    };
  }, [needsCheck, key, refetch]);

  if (!needsCheck) {
    return { windowSessionCount: cached, hasSessionsOutsideWindow: null };
  }
  if (check?.key !== key) {
    return { windowSessionCount: null, hasSessionsOutsideWindow: null };
  }
  return {
    windowSessionCount: check.windowSessionCount,
    hasSessionsOutsideWindow:
      check.allTimeSessionCount === null ? null : check.allTimeSessionCount > 0,
  };
}

async function settleWindowSessionCount(
  readAllTime: () => Promise<UtilizationInsightsResponse>,
  refetch: UseQueryResult<UtilizationInsightsResponse>["refetch"]
): Promise<Omit<SettleCheck, "key">> {
  try {
    const allTime = await readAllTime();
    const window = await refetch();
    return {
      allTimeSessionCount: utilizationWindowSessionCount(allTime, false),
      windowSessionCount: window.isSuccess
        ? utilizationWindowSessionCount(window.data, false)
        : null,
    };
  } catch {
    return { allTimeSessionCount: null, windowSessionCount: null };
  }
}

export function useViewerSessionHistory({
  enabled,
  localHasSessions,
  readsCloud,
  scope,
}: {
  enabled: boolean;
  localHasSessions: boolean;
  readsCloud: boolean;
  scope: InsightsScope;
}): boolean | null {
  const query = useAgentSessions(
    {
      countOnly: true,
      limit: 1,
      viewerScope:
        scope === InsightsScope.Me
          ? AgentSessionViewerScope.Self
          : AgentSessionViewerScope.Organization,
    },
    { enabled }
  );
  if (!readsCloud) {
    return localHasSessions;
  }
  if (query.isError) {
    return false;
  }
  return query.isSuccess ? (query.data?.total ?? 0) > 0 : null;
}
