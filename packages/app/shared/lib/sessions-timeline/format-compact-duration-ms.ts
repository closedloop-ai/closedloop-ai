import { formatDurationMs } from "@repo/app/shared/lib/format-duration-ms";

const SECOND_MS = 1000;
const MINUTE_SECONDS = 60;
const HOUR_MINUTES = 60;
const DAY_HOURS = 24;

export function formatCompactDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) {
    return "—";
  }
  if (ms < MINUTE_SECONDS * SECOND_MS) {
    return formatDurationMs(ms);
  }
  const totalMinutes = Math.floor(Math.round(ms / SECOND_MS) / MINUTE_SECONDS);
  const seconds = Math.round(ms / SECOND_MS) % MINUTE_SECONDS;
  if (totalMinutes < HOUR_MINUTES) {
    return joinParts(`${totalMinutes}m`, seconds, "s");
  }
  const totalHours = Math.floor(totalMinutes / HOUR_MINUTES);
  if (totalHours < DAY_HOURS) {
    return joinParts(`${totalHours}h`, totalMinutes % HOUR_MINUTES, "m");
  }
  return joinParts(
    `${Math.floor(totalHours / DAY_HOURS)}d`,
    totalHours % DAY_HOURS,
    "h"
  );
}

function joinParts(lead: string, remainder: number, unit: string): string {
  return remainder === 0 ? lead : `${lead} ${remainder}${unit}`;
}
