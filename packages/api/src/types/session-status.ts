export const SESSION_STATUS = {
  ACTIVE: "active",
  INACTIVE: "inactive",
  ERROR: "error",
} as const;

export type SessionStatus =
  (typeof SESSION_STATUS)[keyof typeof SESSION_STATUS];

export const DISPLAYED_SESSION_STATUS = {
  ...SESSION_STATUS,
} as const;

export type DisplayedSessionStatus =
  (typeof DISPLAYED_SESSION_STATUS)[keyof typeof DISPLAYED_SESSION_STATUS];

export const LEGACY_WAITING_WIRE_STATUS = "waiting";

export const RETIRED_DISPLAY_FACET_SPELLINGS = [
  "waiting",
  "stale",
  "unknown",
] as const;

const CANONICAL_SESSION_STATUS_FOLD: Record<
  DisplayedSessionStatus,
  DisplayedSessionStatus
> = {
  [SESSION_STATUS.ACTIVE]: SESSION_STATUS.ACTIVE,
  [SESSION_STATUS.INACTIVE]: SESSION_STATUS.INACTIVE,
  [SESSION_STATUS.ERROR]: SESSION_STATUS.ERROR,
};

export const RECOGNIZED_SESSION_STATUS_VALUES: readonly string[] = Object.keys(
  CANONICAL_SESSION_STATUS_FOLD
);

function foldSessionStatus(status: string): DisplayedSessionStatus {
  return Object.hasOwn(CANONICAL_SESSION_STATUS_FOLD, status)
    ? CANONICAL_SESSION_STATUS_FOLD[status as DisplayedSessionStatus]
    : SESSION_STATUS.ACTIVE;
}

export function normalizeSessionStatus(status: string): SessionStatus {
  if (!Object.hasOwn(CANONICAL_SESSION_STATUS_FOLD, status)) {
    return SESSION_STATUS.ACTIVE;
  }
  return LIFECYCLE_SESSION_STATUS_FOLD[
    CANONICAL_SESSION_STATUS_FOLD[status as DisplayedSessionStatus]
  ];
}

export function normalizeDisplayedSessionStatus(
  status: string
): DisplayedSessionStatus {
  return normalizeSessionStatus(status);
}

const LIFECYCLE_SESSION_STATUS_FOLD: Record<
  DisplayedSessionStatus,
  SessionStatus
> = {
  [SESSION_STATUS.ACTIVE]: SESSION_STATUS.ACTIVE,
  [SESSION_STATUS.INACTIVE]: SESSION_STATUS.INACTIVE,
  [SESSION_STATUS.ERROR]: SESSION_STATUS.ERROR,
};

export const TERMINAL_SESSION_STATUSES: ReadonlySet<string> = new Set([
  SESSION_STATUS.INACTIVE,
  SESSION_STATUS.ERROR,
]);

export const STALE_SESSION_DISPLAY_THRESHOLD_HOURS = 24;

const MS_PER_HOUR = 60 * 60 * 1000;

export function resolveDisplayedSessionStatus(input: {
  status: string;
  lastActivityAt?: Date | string | null;
  startedAt?: Date | string | null;
  now?: Date;
}): SessionStatus {
  return normalizeSessionStatus(input.status);
}

export function isSessionDisplayStale(
  lastActivityAt: Date | string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!lastActivityAt) {
    return false;
  }
  const timestamp =
    lastActivityAt instanceof Date ? lastActivityAt : new Date(lastActivityAt);
  const elapsedMs = now.getTime() - timestamp.getTime();
  if (!Number.isFinite(elapsedMs)) {
    return false;
  }
  return elapsedMs > STALE_SESSION_DISPLAY_THRESHOLD_HOURS * MS_PER_HOUR;
}

export const SessionDurationLifecycle = {
  Ended: "ended",
  Running: "running",
  Indeterminate: "indeterminate",
} as const;
export type SessionDurationLifecycle =
  (typeof SessionDurationLifecycle)[keyof typeof SessionDurationLifecycle];

export function resolveSessionDurationLifecycle(
  status: string | null | undefined
): SessionDurationLifecycle {
  if (status == null) {
    return SessionDurationLifecycle.Indeterminate;
  }
  const folded = foldSessionStatus(status.toLowerCase());
  if (folded === SESSION_STATUS.INACTIVE || folded === SESSION_STATUS.ERROR) {
    return SessionDurationLifecycle.Ended;
  }
  return SessionDurationLifecycle.Running;
}

export function isRecognizedSessionStatus(
  status: string
): status is DisplayedSessionStatus {
  return Object.hasOwn(CANONICAL_SESSION_STATUS_FOLD, status);
}

export function foldToDisplayedSessionStatus(
  status: string
): DisplayedSessionStatus {
  return normalizeDisplayedSessionStatus(status);
}
