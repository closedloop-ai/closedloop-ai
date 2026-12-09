import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  AwaitingInputEvidence,
  classifyAwaitingInputEvidence,
  resolveDisplayedSessionStatusWithWaiting,
} from "@repo/app/agents/lib/session-displayed-status-with-waiting";
import type { QueryStatus } from "@tanstack/react-query";

export const SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS = 30 * 1000;

export const SESSIONS_SUMMARY_ACTIVE_REFETCH_INTERVAL_MS = 2 * 60 * 1000;

export const SESSIONS_ACTIVE_ROW_REFETCH_ERROR_BACKOFF_MS = 5 * 60 * 1000;

export function hasActiveSessionRow(
  items: readonly AgentSessionListItem[] | undefined,
  now?: Date
): boolean {
  return (items ?? []).some((item) => {
    const displayed = resolveDisplayedSessionStatusWithWaiting({
      awaitingInputSince: item.awaitingInputSince,
      endedAt: item.endedAt,
      lastActivityAt: item.lastActivityAt,
      now,
      startedAt: item.startedAt,
      status: item.status,
    });
    if (displayed !== SESSION_STATUS.ACTIVE) {
      return false;
    }
    return (
      classifyAwaitingInputEvidence({
        awaitingInputSince: item.awaitingInputSince,
        endedAt: item.endedAt,
      }) !== AwaitingInputEvidence.Waiting
    );
  });
}

export function resolveSessionsActiveRefetchInterval(
  input: Readonly<{
    enabled: boolean;
    intervalMs?: number;
    items: readonly AgentSessionListItem[] | undefined;
    now?: Date;
    status?: QueryStatus;
  }>
): number | false {
  if (!input.enabled) {
    return false;
  }
  if (!hasActiveSessionRow(input.items, input.now)) {
    return false;
  }
  return input.status === "error"
    ? SESSIONS_ACTIVE_ROW_REFETCH_ERROR_BACKOFF_MS
    : (input.intervalMs ?? SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS);
}
