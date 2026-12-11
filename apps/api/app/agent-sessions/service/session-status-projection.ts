import {
  type DisplayedSessionStatus,
  resolveDisplayedSessionStatus,
} from "@repo/api/src/types/session-status";

export function projectDisplayedSessionStatus(
  record: {
    status: string;
    awaitingInputSince: Date | null;
    sessionEndedAt: Date | null;
    lastActivityAt?: Date | null;
    sessionStartedAt?: Date | null;
    endsWithError?: boolean | null;
  },
  now: Date = new Date()
): DisplayedSessionStatus {
  return resolveDisplayedSessionStatus({
    status: record.status,
    lastActivityAt: record.lastActivityAt,
    startedAt: record.sessionStartedAt,
    now,
  });
}
