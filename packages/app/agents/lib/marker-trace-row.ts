import type {
  AgentSessionDetail,
  SessionMarker,
} from "@repo/api/src/types/agent-session";
import {
  clamp,
  clampNonNegativeCount,
  clampPercent,
} from "@repo/api/src/utils/math";
import { NEAREST_TIME_MAX_DISTANCE_MS } from "@repo/app/agents/lib/timeline-row-space";
import { getWindowPercent } from "@repo/app/shared/lib/session-trace/timeline-geometry";
import {
  getDateMs,
  getTurnItemMs,
  hasTraceRow,
  type SessionTimelineWindow,
} from "@repo/app/shared/lib/session-trace/timeline-window-bounds";

export function resolveExplicitTraceRow(
  explicitRow: number | null | undefined,
  index: MarkerRowIndex,
  timestamp: unknown,
  fallbackRow: number,
  fallbackPercent: number
): number {
  if (typeof explicitRow === "number" && Number.isFinite(explicitRow)) {
    return clampNonNegativeCount(explicitRow);
  }
  return resolveLimitTraceRow(index, timestamp, fallbackRow, fallbackPercent);
}

export function resolveLimitTraceRow(
  index: MarkerRowIndex,
  timestamp: unknown,
  fallbackRow: number,
  fallbackPercent: number
): number {
  const timestampMs = getDateMs(timestamp);
  const nearest = Number.isFinite(timestampMs)
    ? findNearestTimedRow(index, timestampMs)
    : undefined;
  if (nearest) {
    return clampNonNegativeCount(nearest.row);
  }
  return getTraceRowFromPercent(index, fallbackPercent, fallbackRow);
}

export function resolvePersistedMarkerPercent(
  index: MarkerRowIndex,
  marker: SessionMarker,
  window: SessionTimelineWindow | null
): number {
  const fromTimestamp = getWindowPercent(window, marker.t);
  if (fromTimestamp !== null) {
    return fromTimestamp;
  }
  const instantMs = resolveMarkerInstantMs(index.session, marker.t);
  if (instantMs !== null) {
    return (
      getWindowPercent(window, new Date(instantMs)) ?? clampPercent(marker.x)
    );
  }
  const rowMs = getPersistedMarkerRowMs(index, marker);
  return getWindowPercent(window, rowMs) ?? clampPercent(marker.x);
}

export function normalizePersistedMarkerRow(
  index: MarkerRowIndex,
  tl: number | undefined,
  timestamp: unknown,
  percent: number
): number | undefined {
  if (typeof tl !== "number" || !Number.isFinite(tl)) {
    return undefined;
  }
  if (index.rowIds.has(tl)) {
    return tl;
  }
  const markerMs = resolveMarkerInstantMs(index.session, timestamp);
  if (markerMs === null) {
    return resolveLimitTraceRow(index, timestamp, tl, percent);
  }
  return getTraceRowWithinReach(index, markerMs);
}

const CLOCK_OFFSET_RE = /^(\d+):(\d{2}):(\d{2})$/;

function resolveMarkerInstantMs(
  session: AgentSessionDetail,
  timestamp: unknown
): number | null {
  const offset =
    typeof timestamp === "string" ? CLOCK_OFFSET_RE.exec(timestamp) : null;
  const originMs = session.span?.startMs;
  if (offset) {
    if (typeof originMs !== "number" || !Number.isFinite(originMs)) {
      return null;
    }
    const [, hours, minutes, seconds] = offset;
    return (
      originMs +
      (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000
    );
  }
  const absoluteMs = getDateMs(timestamp);
  return Number.isFinite(absoluteMs) ? absoluteMs : null;
}

function getTraceRowWithinReach(
  index: MarkerRowIndex,
  timestampMs: number
): number | undefined {
  const nearest = findNearestTimedRow(index, timestampMs);
  return nearest &&
    Math.abs(nearest.ms - timestampMs) <= NEAREST_TIME_MAX_DISTANCE_MS
    ? clampNonNegativeCount(nearest.row)
    : undefined;
}

function getPersistedMarkerRowMs(
  index: MarkerRowIndex,
  marker: SessionMarker
): Date | null {
  const row = normalizePersistedMarkerRow(index, marker.tl, marker.t, marker.x);
  if (row === undefined) {
    return null;
  }
  const ms = index.timedMsByRow.get(row);
  return ms === undefined ? null : new Date(ms);
}

/**
 * The timed transcript row nearest `timestampMs`, ties going to the row that
 * comes first in the transcript — the same answer a scan in transcript order
 * keeping the first strictly-nearer row gives, by binary search over
 * {@link MarkerRowIndex.timedByMs}.
 */
function findNearestTimedRow(
  index: MarkerRowIndex,
  timestampMs: number
): { ms: number; order: number; row: number } | undefined {
  const entries = index.timedByMs;
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((entries[middle]?.ms ?? 0) < timestampMs) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const after = entries[low];
  const before = entries[low - 1];
  if (!(after && before)) {
    return after ?? before;
  }
  const afterDistance = Math.abs(after.ms - timestampMs);
  const beforeDistance = Math.abs(before.ms - timestampMs);
  if (afterDistance === beforeDistance) {
    return after.order < before.order ? after : before;
  }
  return afterDistance < beforeDistance ? after : before;
}

function getTraceRowFromPercent(
  index: MarkerRowIndex,
  percent: number,
  fallbackRow: number
): number {
  const rows = index.traceRows;
  if (rows.length === 0) {
    return clampNonNegativeCount(fallbackRow);
  }
  const position = clamp(
    Math.round((clampPercent(percent) / 100) * (rows.length - 1)),
    0,
    rows.length - 1
  );
  return clampNonNegativeCount(rows[position] ?? fallbackRow);
}

/**
 * ISS-14846: the transcript lookups every marker in one building pass shares —
 * row membership, the first timed row per row id, the timed rows sorted by
 * instant, and the trace rows in transcript order. Built once per pass from
 * that pass's session and never cached across passes, so a later session or an
 * updated transcript always gets its own.
 */
export type MarkerRowIndex = {
  session: AgentSessionDetail;
  rowIds: ReadonlySet<unknown>;
  timedMsByRow: ReadonlyMap<unknown, number>;
  /** One entry per distinct instant: the earliest transcript row at it. */
  timedByMs: readonly { ms: number; order: number; row: number }[];
  /** `_row` of every `hasTraceRow` item, in transcript order. */
  traceRows: readonly number[];
};

export function createMarkerRowIndex(
  session: AgentSessionDetail
): MarkerRowIndex {
  const rowIds = new Set<unknown>();
  const timedMsByRow = new Map<unknown, number>();
  const timed: { ms: number; order: number; row: number }[] = [];
  const traceRows: number[] = [];
  for (const item of session.turnItems ?? []) {
    if (!("_row" in item)) {
      continue;
    }
    const row = item._row;
    rowIds.add(row);
    if (!hasTraceRow(item)) {
      continue;
    }
    traceRows.push(row);
    const ms = getTurnItemMs(item);
    if (!Number.isFinite(ms)) {
      continue;
    }
    if (!timedMsByRow.has(row)) {
      timedMsByRow.set(row, ms);
    }
    timed.push({ ms, order: timed.length, row });
  }
  timed.sort((left, right) => left.ms - right.ms || left.order - right.order);
  const timedByMs = timed.filter(
    (entry, index) => index === 0 || timed[index - 1]?.ms !== entry.ms
  );
  return { session, rowIds, timedMsByRow, timedByMs, traceRows };
}
