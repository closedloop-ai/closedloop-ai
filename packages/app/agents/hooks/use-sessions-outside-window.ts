"use client";

import { useQuery } from "@tanstack/react-query";
import {
  isSessionsListNarrowedOnlyByWindow,
  type SessionsWindowNarrowing,
} from "../components/sessions/sessions-list-surface-model";
import { useAgentSessionsDataSource } from "../data-source/provider";
import { isValidSessionsListTotal } from "../lib/sessions-list-read-state";
import {
  agentSessionKeys,
  SESSIONS_OUTSIDE_WINDOW_PROBE_FILTERS,
} from "./agent-session-keys";

export function useSessionsOutsideWindow({
  isListSettledEmpty,
  ...narrowing
}: SessionsWindowNarrowing & {
  isListSettledEmpty: boolean;
}): SessionsOutsideWindowProbe {
  const enabled =
    isListSettledEmpty && isSessionsListNarrowedOnlyByWindow(narrowing);
  const dataSource = useAgentSessionsDataSource();
  const query = useQuery({
    enabled,
    queryFn: () => dataSource.list(SESSIONS_OUTSIDE_WINDOW_PROBE_FILTERS),
    queryKey: agentSessionKeys.list(
      dataSource.scope,
      SESSIONS_OUTSIDE_WINDOW_PROBE_FILTERS
    ),
  });
  if (!enabled) {
    return NOT_ASKED;
  }
  const total = query.data?.total;
  return {
    hasSessionsOutsideWindow: isValidSessionsListTotal(total)
      ? total > 0
      : undefined,
    isPending: query.isPending,
  };
}

export type SessionsOutsideWindowProbe = {
  hasSessionsOutsideWindow: boolean | undefined;
  isPending: boolean;
};

const NOT_ASKED: SessionsOutsideWindowProbe = {
  hasSessionsOutsideWindow: undefined,
  isPending: false,
};
