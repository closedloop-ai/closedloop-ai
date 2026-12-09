import { formatStaleAsOfLabel, toDateTimeAttribute } from "./format";

export const SESSION_LIMIT_STALE_DISPLAY_AFTER_MS = 5 * 60 * 1000;

export function isSessionLimitSnapshotStale(
  fetchedAt: string | null | undefined,
  now: Date = new Date(),
  staleAfterMs: number = SESSION_LIMIT_STALE_DISPLAY_AFTER_MS
): boolean {
  if (!fetchedAt) {
    return false;
  }
  const fetchedMs = new Date(fetchedAt).getTime();
  if (Number.isNaN(fetchedMs)) {
    return false;
  }
  return now.getTime() - fetchedMs > staleAfterMs;
}

export type SessionLimitStaleCaveat = {
  label: string;
  dateTime: string;
};

export function selectSessionLimitStaleCaveat(
  fetchedAt: string | null | undefined,
  now: Date | undefined,
  timeZone: string | undefined
): SessionLimitStaleCaveat | null {
  if (!isSessionLimitSnapshotStale(fetchedAt, now)) {
    return null;
  }
  const label = formatStaleAsOfLabel(fetchedAt, timeZone);
  const dateTime = toDateTimeAttribute(fetchedAt);
  if (!(label && dateTime)) {
    return null;
  }
  return { label, dateTime };
}
