export const PG_TIMESTAMP_MIN_MS = Date.UTC(-4712, 0, 1);

export function isBelowPgTimestampFloor(instant: Date | number): boolean {
  return Number(instant) < PG_TIMESTAMP_MIN_MS;
}
