import type { CodexRateLimitWindowView } from "../components/detail/codex-runtime-metadata";

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 60 * 24;
const MINUTES_PER_WEEK = MINUTES_PER_DAY * 7;
const SECONDS_PER_MINUTE = 60;

export function formatMinutesSpan(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes));
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes}m`;
  }
  const days = Math.floor(minutes / MINUTES_PER_DAY);
  const hours = Math.floor((minutes % MINUTES_PER_DAY) / MINUTES_PER_HOUR);
  const remMinutes = minutes % MINUTES_PER_HOUR;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(`${days}d`);
  }
  if (hours > 0) {
    parts.push(`${hours}h`);
  }
  if (remMinutes > 0 && days === 0) {
    parts.push(`${remMinutes}m`);
  }
  return parts.join(" ");
}

export function formatCodexRateLimitWindowLabel(
  windowMinutes: number | null
): string | null {
  if (windowMinutes == null) {
    return null;
  }
  if (windowMinutes === MINUTES_PER_WEEK) {
    return "weekly";
  }
  return formatMinutesSpan(windowMinutes);
}

export function formatCodexRateLimitWindow(
  window: CodexRateLimitWindowView,
  nowEpochSeconds: number = Date.now() / 1000
): string {
  const parts: string[] = [];
  if (window.usedPercent != null) {
    parts.push(`${Math.round(window.usedPercent)}% used`);
  }
  if (window.resetsAtEpochSeconds != null) {
    const remainingSeconds = Math.max(
      0,
      window.resetsAtEpochSeconds - nowEpochSeconds
    );
    parts.push(
      remainingSeconds < SECONDS_PER_MINUTE
        ? "resets now"
        : `resets in ${formatMinutesSpan(remainingSeconds / SECONDS_PER_MINUTE)}`
    );
  }
  return parts.join(" | ");
}
