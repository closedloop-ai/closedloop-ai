import {
  type DisplayedSessionStatus,
  resolveDisplayedSessionStatus,
} from "@repo/api/src/types/session-status";
import { toSessionInstant } from "@repo/app/shared/lib/session-trace/timeline-duration";

export function resolveDisplayedSessionStatusWithWaiting(input: {
  status: string;
  awaitingInputSince?: Date | string | null;
  endedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  startedAt?: Date | string | null;
  now?: Date;
}): DisplayedSessionStatus {
  return resolveDisplayedSessionStatus({
    lastActivityAt: input.lastActivityAt,
    now: input.now,
    startedAt: input.startedAt,
    status: input.status,
  });
}

export function classifyAwaitingInputEvidence(input: {
  awaitingInputSince?: Date | string | null;
  endedAt?: Date | string | null;
}): AwaitingInputEvidence {
  const ended = classifyInstant(input.endedAt);
  if (ended === InstantEvidence.Invalid) {
    return AwaitingInputEvidence.Unreadable;
  }
  if (ended === InstantEvidence.Valid) {
    return AwaitingInputEvidence.None;
  }
  return classifyInstant(input.awaitingInputSince) === InstantEvidence.Valid
    ? AwaitingInputEvidence.Waiting
    : AwaitingInputEvidence.None;
}

export const AwaitingInputEvidence = {
  None: "none",
  Waiting: "waiting",
  Unreadable: "unreadable",
} as const;

export type AwaitingInputEvidence =
  (typeof AwaitingInputEvidence)[keyof typeof AwaitingInputEvidence];

const InstantEvidence = {
  Absent: "absent",
  Valid: "valid",
  Invalid: "invalid",
} as const;

type InstantEvidence = (typeof InstantEvidence)[keyof typeof InstantEvidence];

function classifyInstant(
  value: Date | string | null | undefined
): InstantEvidence {
  if (value == null || value === "") {
    return InstantEvidence.Absent;
  }
  return toSessionInstant(value) === null
    ? InstantEvidence.Invalid
    : InstantEvidence.Valid;
}
