import {
  resolveSessionDurationLifecycle,
  SessionDurationLifecycle,
} from "@repo/api/src/types/session-status";
import { displayUserName } from "@/lib/user-display-name";
import { projectDisplayedSessionStatus } from "./session-status-projection";

export function resolveDisplayDurationMs(
  candidate: DurationSortCandidate,
  nowMs: number,
  displayedStatus: string | null = resolveDisplayedStatus(
    candidate,
    new Date(nowMs)
  )
): number | null {
  const start = candidate.sessionStartedAt?.getTime();
  if (start === undefined) {
    return null;
  }
  const end = resolveDisplayDurationEndMs(candidate, nowMs, displayedStatus);
  if (end === null) {
    return null;
  }
  const span = end - start;
  return span > 0 ? span : null;
}

type DurationSortCandidate = {
  sessionStartedAt: Date | null;
  sessionEndedAt: Date | null;
  artifact?: { status: string | null } | null;
  awaitingInputSince?: Date | null;
  lastActivityAt?: Date | null;
  endsWithError?: boolean | null;
};

function resolveDisplayDurationEndMs(
  candidate: Pick<DurationSortCandidate, "sessionEndedAt">,
  nowMs: number,
  displayedStatus: string | null
): number | null {
  if (
    resolveSessionDurationLifecycle(displayedStatus) ===
    SessionDurationLifecycle.Running
  ) {
    return nowMs;
  }
  return candidate.sessionEndedAt?.getTime() ?? null;
}

export function resolveOwnerSortKey(candidate: {
  artifact: {
    assignee: Parameters<typeof displayUserName>[0] | null;
  };
}): string | null {
  const user = candidate.artifact.assignee;
  if (!user) {
    return null;
  }
  return displayUserName(user).toLowerCase();
}

function resolveDisplayedStatus(
  candidate: DurationSortCandidate,
  now: Date
): string | null {
  const status = candidate.artifact?.status;
  if (status == null) {
    return null;
  }
  return projectDisplayedSessionStatus(
    {
      status,
      awaitingInputSince: candidate.awaitingInputSince ?? null,
      sessionEndedAt: candidate.sessionEndedAt,
      lastActivityAt: candidate.lastActivityAt,
      sessionStartedAt: candidate.sessionStartedAt,
      endsWithError: candidate.endsWithError,
    },
    now
  );
}

export function resolveRecordUpdatedAt(candidate: {
  updatedAt?: Date | null;
  artifact?: { updatedAt?: Date | null } | null;
}): Date | null {
  const detailUpdatedAt = candidate.updatedAt ?? null;
  const parentUpdatedAt = candidate.artifact?.updatedAt ?? null;
  if (!(detailUpdatedAt && parentUpdatedAt)) {
    return detailUpdatedAt ?? parentUpdatedAt;
  }
  return detailUpdatedAt.getTime() >= parentUpdatedAt.getTime()
    ? detailUpdatedAt
    : parentUpdatedAt;
}
