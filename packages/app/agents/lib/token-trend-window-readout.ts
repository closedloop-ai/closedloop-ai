import type { TokenTrendResponse } from "@repo/api/src/types/agent-component-analytics";
import { capitalize } from "@repo/app/shared/lib/capitalize";
import { DATE_RANGE_LABELS } from "../../shared/lib/format-utils";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const TRUNCATED_CLAUSE = "most recent sessions only";
const CANONICAL_WINDOW_LABEL_BY_DAYS = new Map<number, string>([
  [7, DATE_RANGE_LABELS["7d"]],
  [30, DATE_RANGE_LABELS["30d"]],
  [90, DATE_RANGE_LABELS["90d"]],
]);

export function tokenTrendWindowReadout(
  data: Pick<TokenTrendResponse, "appliedWindow" | "truncated"> | undefined,
  nowMs: number
): string | null {
  const days = appliedWindowDays(data?.appliedWindow, nowMs);
  const truncated = data?.truncated === true;
  if (days === null) {
    return truncated ? capitalize(TRUNCATED_CLAUSE) : null;
  }
  const window =
    CANONICAL_WINDOW_LABEL_BY_DAYS.get(days) ??
    `Last ${days} ${days === 1 ? "day" : "days"}`;
  return truncated ? `${window} · ${TRUNCATED_CLAUSE}` : window;
}

function appliedWindowDays(
  appliedWindow: TokenTrendResponse["appliedWindow"],
  nowMs: number
): number | null {
  if (!appliedWindow) {
    return null;
  }
  const since = Date.parse(appliedWindow.since);
  const until = appliedWindow.until ? Date.parse(appliedWindow.until) : nowMs;
  if (Number.isNaN(since) || Number.isNaN(until) || until < since) {
    return null;
  }
  return Math.max(1, Math.round((until - since) / MS_PER_DAY));
}
