const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const TENTHS_PER_SECOND = 10;
const MS_PER_TENTH = MS_PER_SECOND / TENTHS_PER_SECOND;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const TENTHS_PER_MINUTE = SECONDS_PER_MINUTE * TENTHS_PER_SECOND;

export function formatSessionTraceDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return "—";
  }
  const wholeMs = Math.round(ms);
  if (wholeMs < MS_PER_SECOND) {
    return `${wholeMs}ms`;
  }
  const tenths = Math.round(ms / MS_PER_TENTH);
  if (tenths < TENTHS_PER_MINUTE) {
    return `${(tenths / TENTHS_PER_SECOND).toFixed(1)}s`;
  }
  const wholeSeconds = Math.round(ms / MS_PER_SECOND);
  if (wholeSeconds < SECONDS_PER_HOUR) {
    return `${Math.floor(wholeSeconds / SECONDS_PER_MINUTE)}m ${wholeSeconds % SECONDS_PER_MINUTE}s`;
  }
  const carriedMs = Math.max(ms, wholeSeconds * MS_PER_SECOND);
  const hours = Math.floor(carriedMs / MS_PER_HOUR);
  const minutes = Math.floor((carriedMs % MS_PER_HOUR) / MS_PER_MINUTE);
  return `${hours}h ${minutes}m`;
}

export function formatSessionTraceCount(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return value.toLocaleString("en-US");
}

export function formatSessionTraceCost(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  if (value > 0 && value < 0.01) {
    return `$${value.toFixed(4)}`;
  }
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}

export function formatSessionTraceAgentLineage(
  agentId: string | undefined,
  parentAgentId: string | undefined
): string {
  if (agentId === undefined) {
    return "—";
  }
  if (parentAgentId === undefined) {
    return agentId;
  }
  return `${agentId} · from ${parentAgentId}`;
}
