import { selectSessionLimitStaleCaveat } from "../lib/freshness";

export type SessionLimitsStaleNoteProps = {
  fetchedAt: string | null;
  now?: Date;
  timeZone?: string;
};

export function SessionLimitsStaleNote({
  fetchedAt,
  now,
  timeZone,
}: SessionLimitsStaleNoteProps) {
  const caveat = selectSessionLimitStaleCaveat(fetchedAt, now, timeZone);
  if (!caveat) {
    return null;
  }

  return (
    <time
      className="font-medium text-[11px] text-muted-foreground"
      data-testid="session-limits-stale-note"
      dateTime={caveat.dateTime}
    >
      {caveat.label}
    </time>
  );
}
