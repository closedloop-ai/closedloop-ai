import {
  normalizeSessionStatus,
  resolveSessionDurationLifecycle,
  SessionDurationLifecycle,
} from "@repo/api/src/types/session-status";
import { resolveDisplayedSessionStatusWithWaiting } from "@repo/app/agents/lib/session-displayed-status-with-waiting";
import {
  resolveSessionDurationWindow,
  resolveSessionWallClockMs,
  type SessionDurationWindow,
  toSessionInstant,
} from "@repo/app/shared/lib/session-trace/timeline-duration";

export function resolveSessionDetailDurationWindow(input: {
  status?: string | null;
  awaitingInputSince?: Date | string | null;
  endedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  startedAt?: Date | string | null;
  now?: Date;
}): SessionDurationWindow {
  const endedAt = toSessionInstant(input.endedAt);
  const status = input.status;
  if (status == null) {
    return resolveSessionDurationWindow(status, endedAt);
  }
  return resolveSessionDurationWindow(
    resolveDisplayedSessionStatusWithWaiting({
      awaitingInputSince: input.awaitingInputSince,
      endedAt: input.endedAt,
      lastActivityAt: input.lastActivityAt,
      now: input.now,
      startedAt: input.startedAt,
      status,
    }),
    endedAt
  );
}

export function isSessionDetailDurationClockRelevant(input: {
  status?: string | null;
}): boolean {
  if (input.status == null) {
    return false;
  }
  return (
    resolveSessionDurationLifecycle(normalizeSessionStatus(input.status)) ===
    SessionDurationLifecycle.Running
  );
}

export function resolveSessionDetailDurationEmptyReason(input: {
  window: SessionDurationWindow;
  status?: string | null;
  awaitingInputSince?: Date | string | null;
  endedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  startedAt?: Date | string | null;
  now?: Date;
}): string | null {
  const now = input.now ?? new Date();
  if (
    resolveSessionWallClockMs(
      input.startedAt ?? null,
      input.window,
      now.getTime()
    ) !== null
  ) {
    return null;
  }
  return input.startedAt == null ? DURATION_NO_START_REASON : null;
}

export const DURATION_NO_START_REASON =
  "No start time recorded for this session";
